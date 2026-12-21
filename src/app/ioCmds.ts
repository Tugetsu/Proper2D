// Import and export commands (SPEC 13 and 14): DXF, DWG, SVG and PDF import, each with
// one options dialog (into the current or a new drawing, unit when the file does not say
// it, layer name clashes, blocks, hatch boundaries, PDF page); DXF, SVG, PDF and PNG
// export with their options. After an export the status bar shows the file name, the
// entity count and the skipped items.

import { Drawing } from '../core/drawing';
import { isDim } from '../core/constraints';
import { evalParams } from '../core/params';
import { drawingHasSmart } from '../core/smartText';
import type { Id } from '../core/types';
import { dwgVersion } from '../io/dwg';
import { UNIT_CHOICES } from '../io/dxf/common';
import { DxfError, importDxf, parseDxf, reportText, type DxfData, type ImportOptions } from '../io/dxf/reader';
import { writeDxf } from '../io/dxf/writer';
import { exportGeometry, type ExportGeom } from '../io/exportGeom';
import { importPdfOps, loadPdfPage, pdfReportText, type PdfJs } from '../io/pdf/reader';
import { PAGE_SIZES, writePdf, type PdfResult } from '../io/pdf/writer';
import { scaleText } from '../io/print/layout';
import { importSvg, parseSvg, SvgError, svgReportText } from '../io/svg/reader';
import { writeSvg } from '../io/svg/writer';
import { ask, type DialogSpec } from '../ui/dialog';
import { dwgToDxfInWorker } from './dwgClient';
import type { Editor } from './editor';
import { DXF_KIND, type FileKind, type Platform } from './platform';
import { renderPng } from './pngExport';
import { pdfImages } from './imageExport';

type ExportFormat = 'dxf' | 'svg' | 'pdf' | 'png';
const EXPORT_FORMATS: readonly (readonly [ExportFormat, string])[] = [['dxf', 'DXF (CAD, laser and CNC programs)'],
    ['svg', 'SVG (vector picture)'], ['pdf', 'PDF (document, true size)'], ['png', 'PNG (picture)']];

// Text of a file: UTF-8, or Windows-1252 when it is not UTF-8 (older DXF files).
function textOf(bytes: Uint8Array): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
}

export const SVG_KIND: FileKind = { description: 'SVG drawing', ext: '.svg', mime: 'image/svg+xml' };

type Field = NonNullable<DialogSpec['fields']>[number];

const PDF_SCALE_ROUNDS = 4;

const TARGET: Field = { key: 'target', label: 'Import into', value: 'current',
    options: [{ id: 'current', label: 'Current drawing' }, { id: 'new', label: 'New drawing' }] };

export interface IoHost {
    newDrawing(): Promise<void>; // Asks about unsaved changes; may leave the drawing as it is
    leavePart(): void;
}

// Result of one import run on the target drawing.
interface ImportRun {
    ids: Id[];
    text: string;
    warnings: string[];
}

export class IoCommands {
    constructor(private readonly ed: Editor, private readonly platform: Platform, private readonly host: IoHost) {}

    register(add: (id: string, label: string, run: () => void) => void, later: (p: Promise<unknown>) => void): void {
        add('import', 'Import', () => { later(this.importAny()); });
        add('export', 'Export', () => { later(this.exportAny()); });
        add('importdxf', 'Import DXF', () => { later(this.importDxf()); });
        add('importdwg', 'Import DWG', () => { later(this.importDwg()); });
        add('importsvg', 'Import SVG', () => { later(this.importSvg()); });
        add('importpdf', 'Import PDF (vector)', () => { later(this.importPdf()); });
        add('exportdxf', 'Export DXF', () => { later(this.exportDxf()); });
        add('exportsvg', 'Export SVG', () => { later(this.exportSvg()); });
        add('exportpdf', 'Export PDF', () => { later(this.exportPdf()); });
        add('exportpng', 'Export PNG', () => { later(this.exportPng()); });
        // QCAD codes (ROADMAP appendix A): XB bitmap, XS SVG, XD PDF export.
        add('xb', 'Export PNG', () => { later(this.exportPng()); });
        add('xs', 'Export SVG', () => { later(this.exportSvg()); });
        add('xd', 'Export PDF', () => { later(this.exportPdf()); });
    }

    private error(msg: string): void {
        this.ed.message(msg, 'error');
        this.ed.changed();
    }

    // Options dialog, then the import into the current or a new drawing.
    private async runImport(name: string, text: string, fields: Field[],
        run: (d: Drawing, values: Record<string, string>) => ImportRun | Promise<ImportRun>,
        onChange?: (values: Record<string, string>) => string | undefined): Promise<void> {
        const r = await ask({ title: 'Import ' + name, text, fields: [TARGET, ...fields], ...(onChange ? { onChange } : {}),
            buttons: [{ id: 'ok', label: 'Import' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        if (r.button !== 'ok') return;
        this.host.leavePart();
        if (r.values['target'] === 'new') {
            const before = this.ed.drawing;
            await this.host.newDrawing();
            if (this.ed.drawing === before) return; // Cancelled
        }
        let res: ImportRun;
        try {
            res = await run(this.ed.drawing, r.values);
        } catch (e) {
            this.error('Cannot import ' + name + ': ' + (e instanceof Error ? e.message : String(e)));
            return;
        }
        this.ed.setSelection(res.ids);
        this.ed.zoomExtents();
        this.ed.message(res.text + ' from ' + name);
        for (const w of res.warnings) this.ed.message(w, 'warn');
        this.ed.changed();
    }

    // ---- File > Import... and Export... (owner 2026-12-20: one entry each) ----

    // One file dialog for every drawing format; the file's type picks the reader.
    async importAny(): Promise<void> {
        const r = await this.platform.openBytes('Drawings (DXF, DWG, SVG, PDF)', ['dxf', 'dwg', 'svg', 'pdf']);
        if (!r) return;
        const name = r.ref.name, bytes = new Uint8Array(r.bytes);
        const ext = /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
        if (ext === 'dxf') await this.importDxfText(textOf(bytes), name);
        else if (ext === 'dwg') await this.importDwgBytes(bytes, name);
        else if (ext === 'svg') await this.importSvgText(textOf(bytes), name);
        else if (ext === 'pdf') await this.importPdfBytes(bytes, name);
        else this.error('Cannot import ' + name + ': not a DXF, DWG, SVG or PDF file');
    }

    private exportAs: ExportFormat = 'pdf'; // The format chosen last (this session)

    // The format first, then that format's options.
    async exportAny(): Promise<void> {
        const r = await ask({ title: 'Export', text: 'Export the drawing as',
            field: { label: 'Format', value: this.exportAs, options: EXPORT_FORMATS.map(([id, label]) => ({ id, label })) },
            buttons: [{ id: 'ok', label: 'Next' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        const f = EXPORT_FORMATS.find(([id]) => id === r.value)?.[0];
        if (r.button !== 'ok' || !f) return;
        this.exportAs = f;
        if (f === 'dxf') await this.exportDxf();
        else if (f === 'svg') await this.exportSvg();
        else if (f === 'pdf') await this.exportPdf();
        else await this.exportPng();
    }

    // ---- DXF and DWG ----

    async importDxf(): Promise<void> {
        const r = await this.platform.openBytes('DXF drawing', ['dxf']);
        if (!r) return;
        await this.importDxfText(textOf(new Uint8Array(r.bytes)), r.ref.name);
    }

    async importDwg(): Promise<void> {
        const r = await this.platform.openBytes('DWG drawing', ['dwg']);
        if (!r) return;
        await this.importDwgBytes(new Uint8Array(r.bytes), r.ref.name);
    }

    async importDwgBytes(bytes: Uint8Array, name: string): Promise<void> {
        const ver = dwgVersion(bytes);
        if (!ver) {
            this.error('Cannot import ' + name + ': not a DWG file');
            return;
        }
        this.ed.message('Reading ' + name + ' (DWG ' + ver + ')...');
        this.ed.changed();
        let conv: { text: string; warning: string | null };
        try {
            conv = await dwgToDxfInWorker(bytes);
        } catch (e) {
            this.error('Cannot import ' + name + ': ' + (e instanceof Error ? e.message : String(e)));
            return;
        }
        await this.importDxfText(conv.text, name, conv.warning);
    }

    async importDxfText(text: string, name: string, extraWarning: string | null = null): Promise<void> {
        let data: DxfData;
        try {
            data = parseDxf(text);
        } catch (e) {
            this.error('Cannot import ' + name + ': ' + (e instanceof DxfError ? e.message : String(e)));
            return;
        }
        const d = this.ed.drawing;
        const fields: Field[] = [];
        const notes: string[] = [];
        // The unit is always offered, preset to the file's $INSUNITS, with the resulting size:
        // a wrong header (QCAD wrote cm for a drawing in mm) is easy to correct (owner 2026-12-13).
        const units: { id: string; label: string; mm: number }[] = [...UNIT_CHOICES];
        let preset = 'mm';
        if (data.unitMm === null) {
            notes.push(name + ' does not say its unit ($INSUNITS). Which unit was it drawn in?');
        } else {
            const known = units.find((c) => Math.abs(c.mm - (data.unitMm ?? 1)) < 1e-12);
            if (!known) units.push({ id: 'file', label: 'From the file (' + data.unitMm + ' mm per unit)', mm: data.unitMm });
            preset = known?.id ?? 'file';
            notes.push(name + ' says its unit is ' + (known?.label.toLowerCase() ?? data.unitMm + ' mm') + '. Check the size.');
        }
        fields.push({ key: 'unit', label: 'Unit', value: preset, options: units.map((c) => ({ id: c.id, label: c.label })) });
        const fileBox = dxfBox(data);
        const unitMm = (v: Record<string, string>): number => units.find((c) => c.id === v['unit'])?.mm ?? 1;
        const sizeNote = (v: Record<string, string>): string | undefined => {
            if (!fileBox) return undefined;
            const w = fileBox.maxX - fileBox.minX, h = fileBox.maxY - fileBox.minY, k = unitMm(v);
            return 'Size: ' + num(w) + ' x ' + num(h) + ' units = ' + num(w * k) + ' x ' + num(h * k) + ' mm'
                + (Math.max(w, h) * k >= 10000 ? ' (' + num(w * k / 1000) + ' x ' + num(h * k / 1000) + ' m)' : '');
        };
        const clash = data.layers.filter((l) => l.name !== '0' && d.layerByName(l.name)).map((l) => l.name);
        if (clash.length) {
            notes.push('Layers also in this drawing: ' + clash.slice(0, 5).join(', ') + (clash.length > 5 ? ', ...' : '') + '.');
            fields.push({ key: 'layers', label: 'Same layer names', value: 'merge', options: [
                { id: 'merge', label: 'Merge (keep this drawing\'s layer settings)' }, { id: 'rename', label: 'Rename ("Cut (2)")' }] });
        }
        const named = [...data.blocks.values()].filter((b) => !b.name.startsWith('*'));
        if (named.length) {
            fields.push({ key: 'blocks', label: 'Blocks', value: 'parts', options: [
                { id: 'parts', label: 'As parts and instances' }, { id: 'explode', label: 'Explode all' }] });
        }
        const hatches = data.entities.some((e) => e.type === 'hatch') || named.some((b) => b.entities.some((e) => e.type === 'hatch'));
        if (hatches) {
            fields.push({ key: 'hatch', label: 'Hatches', value: 'skip', options: [
                { id: 'skip', label: 'Skip' }, { id: 'bounds', label: 'Import boundaries' }] });
        }
        await this.runImport(name, notes.join(' ') || 'Import options', fields, (target, v) => {
            const scale = unitMm(v);
            const opts: ImportOptions = { layers: v['layers'] === 'rename' ? 'rename' : 'merge',
                blocks: v['blocks'] === 'explode' ? 'explode' : 'parts', hatch: v['hatch'] === 'bounds' };
            const { report, ids } = importDxf(target, data, scale, opts);
            return { ids, text: reportText(report), warnings: [...(extraWarning ? [extraWarning] : []), ...report.warnings] };
        }, sizeNote);
    }

    // ---- SVG ----

    async importSvg(): Promise<void> {
        const r = await this.platform.openBytes('SVG drawing', ['svg']);
        if (!r) return;
        await this.importSvgText(textOf(new Uint8Array(r.bytes)), r.ref.name);
    }

    async importSvgText(text: string, name: string): Promise<void> {
        let doc;
        try {
            doc = parseSvg(text);
        } catch (e) {
            this.error('Cannot import ' + name + ': ' + (e instanceof SvgError ? e.message : String(e)));
            return;
        }
        const fields: Field[] = doc.absolute ? [] : [{ key: 'dpi', label: 'Pixel size', value: '96', options: [
            { id: '96', label: '96 per inch (CSS, Inkscape)' }, { id: '72', label: '72 per inch (Illustrator)' },
            { id: '90', label: '90 per inch (old Inkscape)' }, { id: '25.4', label: '1 px = 1 mm' }] }];
        const note = doc.absolute ? 'Units from the file (width and height).' : name + ' gives its size in pixels. How large is a pixel?';
        await this.runImport(name, note, fields, (target, v) => {
            const mmPerUnit = doc.absolute ? 1 : 25.4 / Number(v['dpi'] ?? '96');
            const { report, ids } = importSvg(target, doc, mmPerUnit);
            return { ids, text: svgReportText(report), warnings: report.warnings };
        });
    }

    // ---- PDF ----

    private async pdfjs(): Promise<PdfJs> {
        const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
        lib.GlobalWorkerOptions.workerSrc = worker.default;
        return lib;
    }

    async importPdf(): Promise<void> {
        const r = await this.platform.openBytes('PDF document', ['pdf']);
        if (!r) return;
        await this.importPdfBytes(new Uint8Array(r.bytes), r.ref.name);
    }

    async importPdfBytes(bytes: Uint8Array, name: string): Promise<void> {
        let lib: PdfJs, first;
        try {
            lib = await this.pdfjs();
            first = await loadPdfPage(lib, bytes.slice(), 1);
        } catch (e) {
            this.error('Cannot import ' + name + ': ' + (e instanceof Error ? e.message : String(e)));
            return;
        }
        const fields: Field[] = first.pages > 1 ? [{ key: 'page', label: 'Page', value: '1',
            options: Array.from({ length: Math.min(first.pages, 200) }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }))}] : [];
        await this.runImport(name, 'Vector paths of one page; text and images are skipped.', fields, async (target, v) => {
            const page = Number(v['page'] ?? '1');
            const ops = page === 1 ? first.ops : (await loadPdfPage(lib, bytes.slice(), page)).ops;
            const { report, ids } = importPdfOps(target, ops, lib.OPS);
            return { ids, text: pdfReportText(report), warnings: [] };
        });
    }

    // ---- export ----

    private baseName(): string {
        return this.ed.fileName.replace(/\.p2d$/i, '');
    }

    // Fields shared by the exports: selection only, layers.
    // "Images: include / leave out" when the drawing has images (PDF and PNG, SPEC 14).
    private imageFields(): Field[] {
        if (![...this.ed.drawing.entities()].some((e) => e.type === 'image')) return [];
        return [{ key: 'images', label: 'Images', value: 'yes', options: [{ id: 'yes', label: 'Include' },
            { id: 'no', label: 'Leave out' }] }];
    }

    private scopeFields(): Field[] {
        const out: Field[] = [];
        if (this.ed.selection.size) {
            out.push({ key: 'scope', label: 'Export', value: 'all', options: [
                { id: 'all', label: 'Whole drawing' }, { id: 'selection', label: 'Selection only (' + this.ed.selection.size + ')' }] });
        }
        out.push({ key: 'layers', label: 'Layers', value: 'export', options: [
            { id: 'export', label: 'Exportable layers' }, { id: 'all', label: 'All visible layers' }] });
        return out;
    }

    private async options(title: string, fields: Field[]): Promise<Record<string, string> | null> {
        const r = await ask({ title, text: 'Export options', fields,
            buttons: [{ id: 'ok', label: 'Export' }, { id: 'cancel', label: 'Cancel' }], cancel: 'cancel' });
        return r.button === 'ok' ? r.values : null;
    }

    private done(file: string, entities: number, skipped: number, extra = '', warn = false): void {
        this.ed.message('Exported ' + file + ': ' + entities + ' entities'
            + (skipped ? ', skipped ' + skipped + ' (construction, hidden or non-exportable layers, points)' : '') + extra,
        warn ? 'warn' : 'info');
        this.ed.changed();
    }

    async exportDxf(): Promise<void> {
        this.host.leavePart();
        const d = this.ed.drawing;
        const fields: Field[] = [
            { key: 'version', label: 'Version', value: this.ed.prefs.exports.dxfVersion, options: [
                { id: 'R2000', label: 'R2000 (AC1015)' }, { id: 'R12', label: 'R12 (AC1009, old readers)' }] },
            ...this.scopeFields(),
            { key: 'curves', label: 'Splines and ellipses', value: this.ed.prefs.exports.dxfCurves, options: [
                { id: 'exact', label: 'As they are (R12: short lines)' }, { id: '0.01', label: 'Short lines, tolerance 0.01 mm' },
                { id: '0.05', label: 'Short lines, tolerance 0.05 mm' }, { id: '0.1', label: 'Short lines, tolerance 0.1 mm' }] },
        ];
        const ents = [...d.entities()];
        if (ents.some((e) => e.type === 'text')) {
            fields.push({ key: 'text', label: 'Text', value: 'text', options: [{ id: 'text', label: 'TEXT entities (font by name)' },
                { id: 'curves', label: 'Curves (outlines, look the same everywhere)' }] });
        }
        if (ents.some((e) => e.type === 'partRef')) {
            fields.push({ key: 'blocks', label: 'Part instances', value: 'explode', options: [
                { id: 'explode', label: 'Exploded geometry' }, { id: 'blocks', label: 'BLOCK / INSERT' }] });
        }
        const v = await this.options('Export DXF', fields);
        if (!v) return;
        this.ed.refreshTexts();
        const r = writeDxf(d, { version: v['version'] === 'R12' ? 'R12' : 'R2000', textAsCurves: v['text'] === 'curves',
            selection: v['scope'] === 'selection' ? [...this.ed.selection] : null, allLayers: v['layers'] === 'all',
            curveTol: v['curves'] && v['curves'] !== 'exact' ? Number(v['curves']) : null, blocks: v['blocks'] === 'blocks' });
        const ref = await this.platform.save(DXF_KIND, this.baseName() + '.dxf', r.text, null, true);
        if (!ref) return;
        this.done(ref.name, r.entities, r.skipped, r.blocks ? ', ' + r.blocks + ' blocks' : '');
    }

    async exportSvg(): Promise<void> {
        this.host.leavePart();
        const v = await this.options('Export SVG', this.scopeFields());
        if (!v) return;
        this.ed.refreshTexts();
        const g = exportGeometry(this.ed.drawing, { selection: v['scope'] === 'selection' ? [...this.ed.selection] : null,
            allLayers: v['layers'] === 'all' });
        const ref = await this.platform.save(SVG_KIND, this.baseName() + '.svg', writeSvg(g, this.baseName()), null, true);
        if (!ref) return;
        this.done(ref.name, g.entities, g.skipped);
    }

    async exportPdf(): Promise<void> {
        this.host.leavePart();
        const d = this.ed.drawing;
        const fields: Field[] = [
            ...this.scopeFields(),
            { key: 'page', label: 'Page size', value: this.ed.prefs.exports.pdfPage, options: Object.entries(PAGE_SIZES).map(([k, [w, h]]) =>
                ({ id: k, label: k + ' (' + w + ' x ' + h + ' mm)' })) },
            { key: 'orient', label: 'Orientation', value: this.ed.prefs.exports.pdfOrient, options: [{ id: 'auto', label: 'Automatic' },
                { id: 'portrait', label: 'Portrait' }, { id: 'landscape', label: 'Landscape' }] },
            { key: 'scale', label: 'Scale', value: this.ed.prefs.exports.pdfScale, options: [{ id: 'fit', label: 'Fit to page' }, { id: '1', label: '1:1' }] },
            { key: 'margin', label: 'Margin (mm)', value: String(this.ed.prefs.exports.pdfMargin) },
        ];
        if (d.constraints().some((c) => isDim(c))) {
            fields.push({ key: 'dims', label: 'Dimensions', value: 'no', options: [{ id: 'no', label: 'Leave out' },
                { id: 'yes', label: 'Include' }] });
        }
        fields.push(...this.imageFields());
        const v = await this.options('Export PDF', fields);
        if (!v) return;
        const margin = Number(v['margin']);
        if (!Number.isFinite(margin) || margin < 0) {
            this.error('Margin must be a number of mm, 0 or more');
            return;
        }
        const sel = v['scope'] === 'selection' ? [...this.ed.selection] : null;
        this.ed.refreshTexts();
        const geom = (): ExportGeom => exportGeometry(d, { selection: sel, allLayers: v['layers'] === 'all', images: v['images'] === 'yes' });
        let g = geom();
        const imgs = await pdfImages(g.images);
        const write = (): PdfResult => writePdf(g, { images: imgs.images, page: v['page'] ?? 'A4', orientation: (v['orient'] ?? 'auto') as 'auto', margin, fit: v['scale'] !== '1',
            title: this.baseName(),
            dims: v['dims'] === 'yes' ? { d, values: evalParams(d.params).values, precision: d.settings.precision } : null });
        let r = write();
        // =.scale shows the scale of the page, which a fitted drawing has only now; a longer text
        // can change it once more.
        if (drawingHasSmart(d, 'scale')) {
            let shown = '1:1';
            for (let i = 0; i < PDF_SCALE_ROUNDS && scaleText(r.scale) !== shown; i++) {
                shown = scaleText(r.scale);
                g = this.ed.atTextScale(r.scale, geom);
                r = write();
            }
        }
        const name = this.baseName() + '.pdf';
        if (!(await this.platform.saveBytes(name, r.bytes, 'PDF document', 'pdf'))) return;
        const scale = r.scale === 1 ? '1:1' : 'scale ' + (r.scale >= 1 ? r.scale.toPrecision(4) + ':1' : '1:' + (1 / r.scale).toPrecision(4));
        this.done(name, g.entities, g.skipped, ' (' + scale + (r.dims ? ', ' + r.dims + ' dimensions' : '')
            + (imgs.images.length ? ', ' + imgs.images.length + ' images' : '') + ')'
            + (imgs.missing ? '; ' + imgs.missing + ' images could not be read' : '')
            + (r.fits ? '' : '; the drawing is larger than the page at 1:1 and is cut at the margins'), !r.fits || imgs.missing > 0);
    }

    async exportPng(): Promise<void> {
        this.host.leavePart();
        const fields: Field[] = [
            ...this.scopeFields(),
            { key: 'res', label: 'Resolution', value: this.ed.prefs.exports.pngRes, options: [
                { id: 'dpi96', label: '96 DPI (1:1)' }, { id: 'dpi150', label: '150 DPI (1:1)' }, { id: 'dpi300', label: '300 DPI (1:1)' },
                { id: 'dpi600', label: '600 DPI (1:1)' }, { id: 'px1024', label: '1024 px (longer side)' },
                { id: 'px2048', label: '2048 px (longer side)' }, { id: 'px4096', label: '4096 px (longer side)' }] },
            { key: 'bg', label: 'Background', value: this.ed.prefs.exports.pngBg, options: [{ id: 'white', label: 'White' }, { id: 'black', label: 'Black' },
                { id: 'transparent', label: 'Transparent' }] },
            { key: 'aa', label: 'Anti-aliasing', value: this.ed.prefs.exports.pngAa, options: [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off (hard edges)' }] },
            ...this.imageFields(),
        ];
        const v = await this.options('Export PNG', fields);
        if (!v) return;
        this.ed.refreshTexts();
        const bg = (v['bg'] ?? 'white') as 'white' | 'black' | 'transparent';
        const g = exportGeometry(this.ed.drawing, { selection: v['scope'] === 'selection' ? [...this.ed.selection] : null,
            allLayers: v['layers'] === 'all', paper: bg === 'black' ? 'dark' : 'light', images: v['images'] === 'yes' });
        if (!g.items.length && !g.images.length) {
            this.error('Nothing to export');
            return;
        }
        const res = v['res'] ?? 'dpi300';
        const n = Number(res.slice(res.startsWith('dpi') ? 3 : 2));
        const r = await renderPng(g, { ...(res.startsWith('dpi') ? { dpi: n } : { px: n }), background: bg, antialias: v['aa'] !== 'off' });
        const name = this.baseName() + '.png';
        if (!(await this.platform.saveBytes(name, r.bytes, 'PNG image', 'png'))) return;
        this.done(name, g.entities, g.skipped, ' (' + r.w + ' x ' + r.h + ' px, ' + Math.round(r.dpi) + ' DPI)'
            + (r.limited ? '; size limited to 16384 px per side' : ''), r.limited);
    }
}

// Extents of a parsed DXF in its own units (a trial import at scale 1); null when empty.
export function dxfBox(data: DxfData): { minX: number; minY: number; maxX: number; maxY: number } | null {
    try {
        const t = new Drawing();
        importDxf(t, data, 1, { layers: 'merge', blocks: 'parts', hatch: false });
        return exportGeometry(t).box;
    } catch {
        return null;
    }
}

// A size for messages: at most 4 significant decimals, no trailing zeros.
function num(v: number): string {
    return String(Number(v.toPrecision(Math.max(4, Math.ceil(Math.log10(Math.abs(v) + 1)) + 1))));
}
