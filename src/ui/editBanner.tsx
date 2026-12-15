// What is being edited from inside (a group, a part) and the way out, over the canvas
// (owner 2026-12-15, Phase 15).

import type { Editor } from '../app/editor';

export function EditBanner({ ed }: { ed: Editor }) {
    const part = ed.partCmds.edit, g = ed.editGroup !== null ? ed.drawing.group(ed.editGroup) : undefined;
    if (!part && !g) return null;
    const run = (cmd: string) => (): void => { ed.runCommand(cmd); ed.changed(); };
    return (
        <div class="edit-banner" data-testid="edit-banner" role="status">
            {g && <div>Editing group <b>{g.name}</b>
                <button class="small" data-testid="leave-group" onClick={run('leavegroup')}>Leave group (Esc)</button></div>}
            {part && <div>Editing part <b>{ed.partCmds.editName}</b>
                <button class="small" data-testid="exit-part" onClick={run('partfinish')}>Exit part editing{g ? '' : ' (Esc)'}</button></div>}
        </div>
    );
}
