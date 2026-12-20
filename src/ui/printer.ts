// Printing in the browser and in the desktop app (Phase 17): the pages (SVG at true size) go into
// a part of the document that only print media show, and the system's print dialog opens. The
// page style sets the paper size and no page margin, so that the printer prints at 100 %.

const ROOT = 'print-root';

export function domPrinter(pages: readonly string[], css: string): Promise<void> {
    document.getElementById(ROOT)?.remove();
    document.getElementById(ROOT + '-style')?.remove();
    const root = document.createElement('div');
    root.id = ROOT;
    root.innerHTML = pages.map((p) => '<div class="print-page">' + p + '</div>').join('');
    const style = document.createElement('style');
    style.id = ROOT + '-style';
    style.textContent = css + '\n'
        + '@media screen { #' + ROOT + ' { display: none; } }\n'
        + '@media print {\n'
        + '  html, body { margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; background: #fff !important; }\n'
        + '  body > *:not(#' + ROOT + ') { display: none !important; }\n'
        + '  #' + ROOT + ' { display: block !important; }\n'
        + '  #' + ROOT + ' .print-page { break-after: page; page-break-after: always; overflow: hidden; }\n'
        + '  #' + ROOT + ' .print-page:last-child { break-after: auto; page-break-after: auto; }\n'
        + '  #' + ROOT + ' svg { display: block; }\n'
        + '}\n';
    document.head.append(style);
    document.body.append(root);
    // The pages stay until the dialog is done (it may return before that), or until the next print.
    const done = (): void => {
        window.removeEventListener('afterprint', done);
        root.remove();
        style.remove();
    };
    window.addEventListener('afterprint', done);
    window.print();
    return Promise.resolve();
}
