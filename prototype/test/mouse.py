from playwright.sync_api import sync_playwright
errs = []
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1400, 'height': 850})
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.goto('file:///home/claude/pcad/dist/pcad.html')
    pg.wait_for_function('!document.getElementById("loading")', timeout=15000)
    cv = pg.locator('#cv').bounding_box()
    def scr(x, y):
        return pg.evaluate(f'pcad.S.view.toScreen({x},{y})')
    def click(x, y):
        sx, sy = scr(x, y)
        pg.mouse.move(cv['x'] + sx, cv['y'] + sy)
        pg.mouse.down(); pg.mouse.up()
    # Line chain: L-shape with auto H/V and closing on start
    pg.keyboard.press('l')
    click(10, 10); click(60, 10.5); click(60.4, 40); click(30, 40); click(10, 10)
    st = pg.evaluate('() => ({ents: Object.values(pcad.S.doc.ents).map(e=>e.type), cons: Object.values(pcad.S.doc.cons).map(c=>c.type), tool: pcad.S.tool, ts: pcad.S.ts, dof: pcad.S.solve.dof})')
    print('chain', st)
    pg.keyboard.press('Escape')
    # Arc: center (80,20), start (90,20), end CCW at (80,30) via sweeping mouse
    pg.keyboard.press('a')
    click(80, 20); click(90, 20)
    for ang in range(5, 95, 10):
        import math
        sx, sy = scr(80 + 10*math.cos(math.radians(ang)), 20 + 10*math.sin(math.radians(ang)))
        pg.mouse.move(cv['x'] + sx, cv['y'] + sy)
    click(80, 30)
    print('arc', pg.evaluate('() => { const a = Object.values(pcad.S.doc.ents).find(e=>e.type==="arc"); const d=pcad.S.doc; return [a, d.points[a.c], d.points[a.s], d.points[a.e]]; }'))
    pg.keyboard.press('Escape'); pg.keyboard.press('Escape')
    # Drag point (30,40) to (25,50) in select mode
    sx, sy = scr(30, 40); ex, ey = scr(25, 50)
    pg.mouse.move(cv['x']+sx, cv['y']+sy); pg.mouse.down()
    for i in range(1, 11):
        pg.mouse.move(cv['x']+sx+(ex-sx)*i/10, cv['y']+sy+(ey-sy)*i/10)
    pg.mouse.up()
    print('drag', pg.evaluate('() => Object.values(pcad.S.doc.points).map(p=>[p.id,+p.x.toFixed(2),+p.y.toFixed(2)])'), pg.evaluate('pcad.S.solve'))
    # Undo the drag
    pg.keyboard.press('Control+z')
    print('undo', pg.evaluate('() => Object.values(pcad.S.doc.points).map(p=>[p.id,+p.x.toFixed(2),+p.y.toFixed(2)])'))
    # Dimension a line by keyboard D with click-selection, edit via inline editor
    sx, sy = scr(35, 10)
    pg.mouse.click(cv['x']+sx, cv['y']+sy)
    pg.keyboard.press('d')
    pg.wait_for_selector('.dimedit')
    pg.fill('.dimedit', '80'); pg.press('.dimedit', 'Enter')
    print('dim', pg.evaluate('() => Object.values(pcad.S.doc.cons).filter(c=>c.expr).map(c=>[c.type,c.expr])'), pg.evaluate('pcad.S.solve.ok'))
    # Tangent: line (60,y) vertical and arc? select arc and right vertical line
    pg.screenshot(path='/home/claude/pcad/test/m1.png')
    # Import DXF
    with pg.expect_file_chooser() as fc:
        pg.click('#bImport')
    fc.value.set_files('/home/claude/pcad/test/in.dxf')
    pg.wait_for_timeout(300)
    print('import msg', pg.text_content('#msg'))
    print('import ents', pg.evaluate('() => Object.values(pcad.S.doc.ents).map(e=>e.type).join(",")'))
    pg.screenshot(path='/home/claude/pcad/test/m2.png')
    # Export
    with pg.expect_download() as dl:
        pg.click('#bExport')
    dl.value.save_as('/home/claude/pcad/test/out2.dxf')
    print('ERRORS', errs)
    b.close()
