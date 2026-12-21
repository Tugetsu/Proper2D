// Options dialog of a tool (owner idea 2026-12-14, Phase 14; like QCAD's options
// dialogs): a picture of what the values mean, the tool's options as fields, OK and
// Cancel. Not modal: the canvas still takes picks. Every valid change is given to the
// tool at once, so the selection's preview follows the values live.

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../app/editor';
import { isGroup, type KeyNode } from '../app/keytree';
import { toolKeys } from '../app/toolkeys';
import type { ToolDialog, ToolOption } from '../tools/tool';

const SQ = (x: number, y: number, s = 14, cls = 'td-shape'): JSX.Element =>
    <rect class={cls} x={x - s / 2} y={y - s / 2} width={s} height={s} />;

// Schematic pictures (drawn here, no image files).
function Picture({ name }: { name: ToolDialog['picture'] }) {
    const body = ((): JSX.Element => {
        switch (name) {
            case 'move': return (<g>
                {SQ(40, 75)}{SQ(120, 35, 14, 'td-shape new')}
                <line class="td-arrow" x1={48} y1={71} x2={110} y2={40} marker-end="url(#td-tip)" />
                <line class="td-dim" x1={40} y1={95} x2={120} y2={95} /><text x={80} y={92}>dX</text>
                <line class="td-dim" x1={145} y1={75} x2={145} y2={35} /><text x={150} y={58}>dY</text>
            </g>);
            case 'rotate': return (<g>
                <line class="td-axis" x1={20} y1={85} x2={150} y2={85} />
                <line class="td-axis" x1={50} y1={85} x2={130} y2={20} />
                {SQ(120, 85)}{SQ(105, 40, 14, 'td-shape new')}
                <path class="td-arrow" d="M 95 85 A 45 45 0 0 0 85 57" marker-end="url(#td-tip)" />
                <circle class="td-pt" cx={50} cy={85} r={3} /><text x={98} y={72}>a</text>
            </g>);
            case 'scale': return (<g>
                <circle class="td-pt" cx={30} cy={90} r={3} />
                {SQ(60, 70, 16)}{SQ(105, 45, 36, 'td-shape new')}
                <line class="td-axis" x1={30} y1={90} x2={130} y2={20} />
                <text x={130} y={90}>f</text>
            </g>);
            case 'mirror': return (<g>
                <line class="td-axis dashed" x1={85} y1={10} x2={85} y2={105} />
                <path class="td-shape" d="M 40 80 L 70 80 L 70 40 Z" />
                <path class="td-shape new" d="M 130 80 L 100 80 L 100 40 Z" />
                <circle class="td-pt" cx={85} cy={60} r={3} /><text x={90} y={20}>a</text>
            </g>);
            case 'rotate2': return (<g>
                <line class="td-axis" x1={30} y1={90} x2={110} y2={90} />
                <line class="td-axis" x1={30} y1={90} x2={88} y2={40} />
                <path class="td-arrow" d="M 80 90 A 50 50 0 0 0 69 59" marker-end="url(#td-tip)" /><text x={82} y={78}>1</text>
                {SQ(135, 90)}{SQ(106, 22)}{SQ(122, 48, 14, 'td-shape new')}
                <line class="td-axis dashed" x1={88} y1={40} x2={106} y2={22} />
                <line class="td-axis dashed" x1={88} y1={40} x2={122} y2={48} />
                <path class="td-arrow" d="M 100 28 A 17 17 0 0 1 105 43" marker-end="url(#td-tip)" /><text x={112} y={36}>2</text>
                <circle class="td-pt" cx={30} cy={90} r={3} /><circle class="td-pt" cx={110} cy={90} r={3} />
                <circle class="td-pt" cx={88} cy={40} r={3} />
                <text x={20} y={106}>C1</text><text x={104} y={106}>C2</text>
            </g>);
            case 'offset': return (<g>
                <line class="td-shape" x1={20} y1={80} x2={150} y2={80} />
                <line class="td-shape new" x1={20} y1={40} x2={150} y2={40} />
                <line class="td-dim" x1={85} y1={80} x2={85} y2={40} /><text x={90} y={64}>d</text>
            </g>);
            case 'grid': return (<g>
                {SQ(35, 85)}{SQ(85, 85, 14, 'td-shape new')}{SQ(135, 85, 14, 'td-shape new')}
                {SQ(35, 40, 14, 'td-shape new')}{SQ(85, 40, 14, 'td-shape new')}{SQ(135, 40, 14, 'td-shape new')}
                <line class="td-dim" x1={35} y1={105} x2={85} y2={105} /><text x={55} y={102}>dX</text>
                <line class="td-dim" x1={15} y1={85} x2={15} y2={40} /><text x={2} y={66}>dY</text>
            </g>);
            default: return (<g>
                <circle class="td-pt" cx={85} cy={60} r={3} />
                {[0, 1, 2, 3, 4, 5].map((i) => SQ(85 + 38 * Math.cos(i * Math.PI / 3), 60 - 38 * Math.sin(i * Math.PI / 3), 12,
                    i ? 'td-shape new' : 'td-shape'))}
                <text x={128} y={20}>n, a</text>
            </g>);
        }
    })();
    return (
        <svg class="td-picture" viewBox="0 0 170 110" width={170} height={110} data-picture={name} aria-hidden="true">
            <defs>
                <marker id="td-tip" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto">
                    <path d="M 0 0 L 10 5 L 0 10 z" class="td-tip" />
                </marker>
            </defs>
            {body}
        </svg>
    );
}

function Field({ ed, o }: { ed: Editor; o: ToolOption }) {
    const [text, setText] = useState(o.value);
    const [err, setErr] = useState<string | null>(null);
    const focused = useRef(false);
    // A value the tool changed (a picked center) shows unless the field is being typed in.
    useEffect(() => { if (!focused.current) setText(o.value); }, [o.value]);
    if (o.kind === 'choice') {
        return (
            <fieldset class="td-choice" data-dopt={o.key}>
                <legend>{o.label}</legend>
                {o.choices?.map((c) => (
                    <label key={c.id}>
                        <input type="radio" name={'td-' + o.key} value={c.id} checked={o.value === c.id}
                            onChange={() => { ed.setToolOption(o.key, c.id); }} />{c.label}
                    </label>
                ))}
            </fieldset>
        );
    }
    if (o.kind === 'button') {
        return <button type="button" class="td-btn" data-dopt={o.key} onClick={() => {
            const e2 = ed.tool?.setOption(o.key, '') ?? null;
            if (e2) ed.message(e2, 'error');
            ed.changed();
        }}>{o.label}</button>;
    }
    return (
        <label class="td-field">{o.label}
            <input data-dopt={o.key} data-expr value={text} class={err ? 'bad' : ''} title={err ?? ''}
                onFocus={() => { focused.current = true; }}
                onBlur={() => { focused.current = false; setText(o.value); setErr(null); }}
                onInput={(e) => {
                    const v = (e.target as HTMLInputElement).value;
                    setText(v);
                    // Live: a valid value goes to the tool at once (preview), a bad one is marked.
                    setErr(ed.setBoxOption(o.key, v));
                }}
                onKeyDown={(e) => {
                    // NAME=value: the parameter is added before OK uses the value.
                    if (e.key === 'Enter' && text.includes('=') && ed.setBoxOption(o.key, text, true)) e.stopPropagation();
                }} />
        </label>
    );
}

// The choices and buttons of a tool without a dialog (Phase 16; before in a bar at the top),
// with the letters that do the same: T, then the letter.
function ToolCard({ ed }: { ed: Editor }) {
    const opts = ed.cardOptions(), keys = toolKeys(ed.tool);
    if (!opts.length || !ed.tool) return null;
    const nodes = keys?.items ?? [];
    let k = 0;
    // A choice has its own row; buttons after each other share one.
    const rows: { o: ToolOption; n: KeyNode | undefined }[][] = [];
    for (const o of opts) {
        const item = { o, n: o.kind === 'text' ? undefined : nodes[k++] };
        const last = rows.at(-1);
        if (o.kind === 'button' && last?.[0]?.o.kind === 'button') last.push(item);
        else rows.push([item]);
    }
    const set = (o: ToolOption, v: string): void => {
        ed.setToolOption(o.key, v);
        ed.refreshSnap();
    };
    return (
        <div class="tool-dialog tool-card" role="group" aria-label={ed.tool.label + ' options'} data-testid="tool-card"
            onMouseDown={(e) => { e.preventDefault(); }}>
            <div class="td-title">{ed.tool.label}<span class="key-panel-path">T</span></div>
            {rows.map((row) => (
                <div key={row[0]?.o.key} class="tc-row">
                    {row.map(({ o, n }) => {
                        const sub = n && isGroup(n) ? n.items : [];
                        if (o.kind === 'button') {
                            return <button key={o.key} type="button" data-opt={o.key} onClick={() => { set(o, ''); }}>
                                {n ? <span class="key">{n.key}</span> : null}{o.label}</button>;
                        }
                        return (<>
                            <span class="key">{n?.key ?? ''}</span>
                            <span class="tc-label">{o.label}</span>
                            {o.choices?.map((c, i) => (
                                <button key={c.id} type="button" data-opt={o.key} data-choice={c.id} title={c.hint} class={c.id === o.value ? 'on' : ''}
                                    aria-pressed={c.id === o.value} onClick={() => { set(o, c.id); }}>
                                    {sub[i] ? <span class="key">{sub[i].key}</span> : null}{c.label}</button>
                            ))}
                        </>);
                    })}
                </div>
            ))}
        </div>
    );
}

export function ToolOptionsDialog({ ed }: { ed: Editor }) {
    const tool = ed.tool;
    const d = tool?.dialog() ?? null;
    if (!tool) return null;
    if (!d) return <ToolCard ed={ed} />;
    const ok = (): void => {
        const err = tool.applyDialog();
        if (err) ed.message(err, 'error');
        ed.changed();
    };
    const cancel = (): void => {
        ed.exitTool();
        ed.changed();
    };
    return (
        <div class="tool-dialog" role="dialog" aria-label={tool.label + ' options'} data-testid="tool-dialog"
            onKeyDown={(e) => {
                if ((e.target as HTMLElement).tagName !== 'INPUT') return;
                if (e.key === 'Enter' && d.canApply) {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                    ok();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    // One step back, as Esc on the canvas (owner 2026-12-15: one meaning per key).
                    (e.target as HTMLInputElement).blur();
                    ed.escape();
                    ed.changed();
                }
            }}>
            <div class="td-title">{tool.label} options</div>
            <div class="td-body">
                <Picture name={d.picture} />
                <div class="td-fields">
                    {d.items ? (
                        <fieldset class="td-items" data-testid="td-items">
                            <legend>{'Entities (' + d.items.length + ')'}</legend>
                            {d.items.map((i) => (
                                <div key={i.id}>{i.label}
                                    <button type="button" title="Take out of the list" onClick={() => {
                                        tool.removeItem(i.id);
                                        ed.changed();
                                    }}>x</button>
                                </div>
                            ))}
                        </fieldset>
                    ) : null}
                    {tool.options().map((o) => <Field key={o.key} ed={ed} o={o} />)}
                </div>
            </div>
            <div class="td-foot">
                <span class="td-hint">{d.hint}</span>
                <button type="button" data-td="ok" disabled={!d.canApply} onClick={ok}>OK</button>
                <button type="button" data-td="cancel" onClick={cancel}>Cancel</button>
            </div>
        </div>
    );
}
