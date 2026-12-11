from playwright.sync_api import sync_playwright
errs=[]
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width':1400,'height':850})
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
    pg.goto('file:///home/claude/pcad/dist/pcad.html')
    pg.wait_for_function('!document.getElementById("loading")', timeout=15000)
    def cmd(s): pg.fill('#cmd', s); pg.press('#cmd','Enter')
    # L-bracket with fillet: line (0,0)-(50,0), arc fillet, line up
    cmd('li'); cmd('0,0'); cmd('40,0'); pg.keyboard.press('Escape')
    cmd('li'); cmd('50,10'); cmd('50,40'); pg.keyboard.press('Escape')
    cmd('ar'); cmd('40,10'); cmd('40,0'); cmd('50,10')
    cmd('sel')
    r = pg.evaluate('''() => {
      const d = pcad.S.doc; const E = Object.values(d.ents);
      const l1 = E.find(e=>e.type==='line' && d.points[e.p2].x===40), l2 = E.find(e=>e.type==='line' && d.points[e.p1].x===50);
      const a = E.find(e=>e.type==='arc');
      const out = {arc: [a.s, a.e], l1: l1.p2, l2: l2.p1};
      pcad.setSel(['e:'+l1.id,'e:'+a.id]); pcad.addConstraintCmd('tan'); out.t1 = pcad.S.solve.ok;
      pcad.setSel(['e:'+l2.id,'e:'+a.id]); pcad.addConstraintCmd('tan'); out.t2 = pcad.S.solve.ok;
      pcad.setSel(['e:'+a.id]); pcad.addConstraintCmd('rad');
      document.querySelector('.dimedit') && document.querySelector('.dimedit').remove();
      const c = Object.values(pcad.S.doc.cons).at(-1);
      out.r = pcad.commit('r', doc=>{doc.cons[c.id].expr='15'});
      const ag = pcad.S.doc; const aa = ag.ents[a.id];
      out.geom = [ag.points[aa.c], ag.points[aa.s], ag.points[aa.e], ag.points[l1.p2], ag.points[l2.p1]].map(p=>[+p.x.toFixed(3),+p.y.toFixed(3)]);
      out.dof = pcad.S.solve.dof; out.cons = Object.values(pcad.S.doc.cons).map(c=>c.type);
      // angle between l1 and l2
      const q1=pcad.S.doc.points[l1.p1]; pcad.runCommand('li'); pcad.runCommand('0,20'); pcad.runCommand('20,35'); pcad.runCommand('sel'); const l3 = Object.values(pcad.S.doc.ents).at(-1); pcad.setSel(['e:'+l1.id,'e:'+l3.id]); pcad.addConstraintCmd('dim');
      document.querySelector('.dimedit') && document.querySelector('.dimedit').remove();
      const c2 = Object.values(pcad.S.doc.cons).at(-1); out.angExpr = c2.expr;
      out.a = pcad.commit('a', doc=>{doc.cons[c2.id].expr='80'});
      out.angDof = pcad.S.solve.dof;
      return out;
    }''')
    print(r)
    # param rename
    cmd('t = 3'); cmd('w = t*10')
    pg.evaluate('''() => { const inp = document.querySelector('#params input.pn'); inp.value='thk'; inp.dispatchEvent(new Event('change')); }''')
    print('rename', pg.evaluate('pcad.S.doc.params'))
    cmd('w = foo+1'); print('bad param msg:', pg.text_content('#msg'), pg.evaluate('pcad.S.doc.params'))
    pg.evaluate('pcad.fitView()'); pg.screenshot(path='/home/claude/pcad/test/c1.png')
    print('ERR', errs); b.close()
