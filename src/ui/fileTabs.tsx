// File tabs above the drawing (Phase 17): one per open file, the shown one highlighted, a star
// before the name for unsaved changes (as in the window title). A click shows the tab; the X or
// a middle click closes it (asking about unsaved changes); + makes a new drawing.

import type { Actions } from '../app/actions';
import type { Editor } from '../app/editor';

export function FileTabs({ ed, actions }: { ed: Editor; actions: Actions }) {
    const tabs = actions.tabs, all = tabs.all, at = tabs.index;
    const close = (i: number): void => {
        void actions.closeTab(i).catch((e: unknown) => {
            ed.message(e instanceof Error ? e.message : String(e), 'error');
            ed.changed();
        });
    };
    return (
        <div class="file-tabs" role="tablist" aria-label="Open files">
            {all.map((t, i) => {
                const dirty = tabs.dirty(t);
                return (
                    <div key={t.id} role="tab" aria-selected={i === at} data-tab={i} title={t.fileRef?.path ?? t.fileName}
                        class={'file-tab' + (i === at ? ' on' : '') + (dirty ? ' dirty' : '')}
                        onMouseDown={(e) => {
                            if (e.button === 1) e.preventDefault(); // No autoscroll
                        }}
                        onMouseUp={(e) => {
                            if (e.button === 1) close(i);
                        }}
                        onClick={() => {
                            actions.showTab(i);
                        }}>
                        <span class="file-tab-name">{(dirty ? '*' : '') + t.fileName}</span>
                        <button type="button" class="file-tab-x" data-close={i} title={dirty ? 'Close (unsaved changes)' : 'Close'}
                            aria-label={'Close ' + t.fileName}
                            onClick={(e) => {
                                e.stopPropagation();
                                close(i);
                            }}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2L8 8M8 2L2 8" /></svg></button>
                    </div>
                );
            })}
            <button type="button" class="file-tab-new" title="New drawing (Ctrl+N)" aria-label="New drawing"
                onClick={() => { void actions.newDrawing(); }}>+</button>
        </div>
    );
}
