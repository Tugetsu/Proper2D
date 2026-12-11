import sys, json
from playwright.sync_api import sync_playwright
url = 'file:///home/claude/pcad/dist/pcad.html'
errs = []
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1400, 'height': 850})
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.goto(url)
    pg.wait_for_function('!document.getElementById("loading")', timeout=15000)
    # Draw a rectangle via command line.
    def cmd(s):
        pg.fill('#cmd', s); pg.press('#cmd', 'Enter')
    cmd('w = 100'); cmd('h = 60'); cmd('d = 8')
    cmd('re'); cmd('0,0'); cmd('90,50')
    cmd('ci'); cmd('20,20'); cmd('6')
    cmd('sel')
    st = pg.evaluate('''() => { const S = pcad.S; return {ents: Object.values(S.doc.ents).map(e=>e.type+e.id), cons: Object.values(S.doc.cons).map(c=>c.type), dof: S.solve.dof, ok: S.solve.ok} }''')
    print('after draw', st)
    # Dimension the bottom line (hdist) = w, right line (vdist) = h, circle dia = d, lock circle center.
    r = pg.evaluate('''() => {
      const S = pcad.S; const d = S.doc;
      const lines = Object.values(d.ents).filter(e=>e.type==='line');
      const bottom = lines.find(l => Math.abs(d.points[l.p1].y) < 1e-6 && Math.abs(d.points[l.p2].y) < 1e-6);
      const right = lines.find(l => Math.abs(d.points[l.p1].x - 90) < 1e-6 && Math.abs(d.points[l.p2].x - 90) < 1e-6);
      const circ = Object.values(d.ents).find(e=>e.type==='circle');
      const out = {};
      pcad.setSel(['e:'+bottom.id]); pcad.addConstraintCmd('hdist');
      let c = Object.values(d.cons).at(-1); out.h1 = pcad.commit('x', (doc)=>{ doc.cons[c.id].expr='w'; });
      pcad.setSel(['e:'+right.id]); pcad.addConstraintCmd('vdist');
      c = Object.values(pcad.S.doc.cons).at(-1); out.v1 = pcad.commit('x', (doc)=>{ doc.cons[c.id].expr='h'; });
      pcad.setSel(['e:'+circ.id]); pcad.addConstraintCmd('dim');
      c = Object.values(pcad.S.doc.cons).at(-1); out.c1 = pcad.commit('x', (doc)=>{ doc.cons[c.id].expr='d'; });
      // circle center 15 from left and bottom
      pcad.setSel(['p:'+circ.c, 'e:'+bottom.id]); pcad.addConstraintCmd('dim');
      c = Object.values(pcad.S.doc.cons).at(-1); out.c2 = pcad.commit('x', (doc)=>{ doc.cons[c.id].expr='15'; });
      const left = lines.find(l => Math.abs(pcad.S.doc.points[l.p1].x) < 1e-6 && Math.abs(pcad.S.doc.points[l.p2].x) < 1e-6);
      pcad.setSel(['p:'+circ.c, 'e:'+left.id]); pcad.addConstraintCmd('dim');
      c = Object.values(pcad.S.doc.cons).at(-1); out.c3 = pcad.commit('x', (doc)=>{ doc.cons[c.id].expr='15'; });
      // corner at origin? check point ids
      out.dof = pcad.S.solve.dof; out.ok = pcad.S.solve.ok;
      return out;
    }''')
    print('dims', r)
    # Fix corner to origin with coincident
    r = pg.evaluate('''() => {
      const d = pcad.S.doc;
      const corner = Object.values(d.points).find(p => p.id !== '0' && Math.abs(p.x) < 1e-6 && Math.abs(p.y) < 1e-6);
      if (corner) { pcad.setSel(['p:0', 'p:' + corner.id]); pcad.addConstraintCmd('coin'); }
      return {dof: pcad.S.solve.dof, ok: pcad.S.solve.ok, err: pcad.S.solve.error};
    }''')
    print('coin', r)
    pg.keyboard.press('Escape')
    pg.evaluate('pcad.fitView()')
    pg.screenshot(path='/home/claude/pcad/test/s1.png')
    # Change param
    cmd('w = 140')
    print('after w=140', pg.evaluate('() => ({ok: pcad.S.solve.ok, dof: pcad.S.solve.dof, pts: Object.values(pcad.S.doc.points).map(p=>[p.id, +p.x.toFixed(3), +p.y.toFixed(3)])})'))
    # Conflict: add vertical to bottom line -> should reject
    r = pg.evaluate('''() => { const d=pcad.S.doc; const bottom = Object.values(d.ents).find(e=>e.type==='line' && Math.abs(d.points[e.p1].y)<1e-6 && Math.abs(d.points[e.p2].y)<1e-6); const n=Object.keys(d.cons).length; pcad.setSel(['e:'+bottom.id]); pcad.addConstraintCmd('ver'); return [n, Object.keys(pcad.S.doc.cons).length, document.getElementById('msg').textContent]; }''')
    print('conflict', r)
    pg.evaluate('pcad.fitView()')
    pg.screenshot(path='/home/claude/pcad/test/s2.png')
    dxf = pg.evaluate('pcad.exportDxf()')
    open('/home/claude/pcad/test/out.dxf', 'w').write(dxf)
    print('ERRORS', errs)
    b.close()
