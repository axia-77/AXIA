# python3 _cururu/teste_tela.py  (a partir da raiz do repositório)
import subprocess, time, os, sys
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/telas'; os.makedirs(OUT, exist_ok=True)
srv = subprocess.Popen(['python3', '-m', 'http.server', '8123'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
URL = 'http://localhost:8123/cururu/'
try:
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for nome, w, h in [('pc', 1280, 860), ('cel', 390, 844)]:
        c = b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/Sao_Paulo', locale='pt-BR', accept_downloads=True); g = c.new_page(); erros = []
        g.on('pageerror', lambda e: erros.append(str(e))); g.on('dialog', lambda d: d.accept())
        def foto(n):
            larg = g.evaluate('document.documentElement.scrollWidth'); assert larg <= w, f'{n}: estoura a largura ({larg})'
            g.screenshot(path=f'{OUT}/{nome}-{n}.png', full_page=True)
        g.goto(URL + '#corrigir'); assert 'Informe pH e KH medidos' in g.inner_text('main') and not g.locator('.vered').count(), 'calculou sem medição'
        g.fill('[name=ph]', '7'); assert not g.locator('.vered').count(), 'calculou sem KH'; g.fill('[name=kh]', '0'); assert g.locator('.vered').count() and 'Não acidifique agora' in g.inner_text('main')
        g.goto(URL + '#tanques'); foto('0-vazio')
        g.click('text=Cadastrar tanque'); g.fill('[name=nome]', 'Sala <b>200</b>'); g.click('summary'); 
        for k, v in dict(c='100', l='50', a='45', dec='10').items(): g.fill(f'dialog [name={k}]', v)
        assert g.input_value('[name=vol]') == '203', g.input_value('[name=vol]')
        g.check('dialog input[value=malawi]'); g.fill('[name=khRep]', '3'); g.screenshot(path=f'{OUT}/{nome}-1-cadastro.png'); g.click('text=Salvar tanque')
        g.fill('[name=ph]', '7,2'); g.fill('[name=kh]', '4'); g.wait_for_selector('.vered'); foto('2-corrigir')
        assert 'Correção recomendada' in g.inner_text('.vered'); g.click('text=Salvar e iniciar o plano'); g.click('text=Marcar como feita'); foto('3-tanque')
        g.click('main >> text=Medir e corrigir'); g.fill('[name=ph]', '7,4'); g.fill('[name=kh]', '4,6'); g.click('text=Salvar medição'); g.wait_for_selector('.graf svg')
        g.reload(); assert g.locator('.graf').count() == 2
        with g.expect_download() as d: g.click('text=Baixar planilha')
        t = open(d.value.path(), encoding='utf-8-sig').read(); assert '"7,2"' in t and 'etapa 1' in t, t
        g.goto(URL + '#corrigir/avulso'); g.click('.seg label:has-text("Salgada")'); g.fill('[name=ph]', '7,7'); g.fill('[name=kh]', '8,5'); foto('4-salgado'); assert 'Não use elevador' in g.inner_text('main')
        g.fill('[name=ph]', '77'); assert 'Confira os dados' in g.inner_text('main')
        g.goto(URL + '#ferramentas'); foto('5-ferramentas'); g.goto(URL + '#dados'); foto('6-dados')
        with g.expect_download() as d: g.click('text=Baixar cópia')
        copia = d.value.path(); g.evaluate('localStorage.clear()'); g.reload(); g.set_input_files('#arq', copia); g.wait_for_function("JSON.parse(localStorage.cururu||'{}').regs?.length==3")
        g.evaluate('localStorage.clear()'); g.goto(URL + '#tanques'); g.reload(); g.click('text=Ver com um tanque de exemplo'); g.wait_for_selector('.graf svg'); g.hover('.graf svg'); foto('7-exemplo')
        g.click('#tema'); foto('8-escuro'); g.goto(URL + '#tanques'); foto('9-tanques')
        # espécies: editar de fábrica, adicionar pelo cadastro do tanque, excluir, restaurar
        L = "JSON.parse(localStorage.cururu)"
        g.goto(URL + '#especies'); tot = g.locator('[data-a=apagaesp]').count(); assert tot == 54, tot
        g.click('[data-a=especie][data-id=malawi]'); g.fill('#dlg2 [name=p0]', '7,8'); g.screenshot(path=f'{OUT}/{nome}-10-especie.png'); g.click('text=Salvar espécie'); g.wait_for_selector('#dlg2', state='hidden'); assert g.locator('[data-a=apagaesp]').count() == 54
        g.goto(URL + '#tanques'); assert 'faixa 7,8 a 8,6' in g.inner_text('main'), g.inner_text('main'); foto('11-cartao')
        g.click('article [data-a=editar]'); g.click('#dlg [data-nova]'); [g.fill(f'#dlg2 [name={k}]', v) for k, v in dict(nome='Peixe <i>teste</i>', p0='7', p1='8', k0='6', k1='9', t0='24', t1='27').items()]; g.click('text=Salvar espécie'); g.wait_for_selector('#dlg2', state='hidden')
        assert g.locator('#dlg [name=esp]:checked').count() == 2 and 'pH 7,8 a 8,0' in g.inner_text('#dlg'); g.click('#dlg >> text=Salvar tanque')
        g.click('article [data-a=editar]'); g.click('#dlg [data-ed=malawi]'); g.click('#dlg2 [data-exc]'); assert g.locator('#dlg [name=esp]:checked').count() == 1; g.click('#dlg >> text=Cancelar'); g.wait_for_selector('#dlg', state='hidden'); g.wait_for_timeout(100)
        assert 'faixa 7,0 a 8,0' in g.inner_text('main')
        g.goto(URL + '#especies'); assert g.locator('[data-a=apagaesp]').count() == 54; g.click('[data-a=restauraesp]'); assert g.locator('[data-a=apagaesp]').count() == 55
        g.click('[data-a=especie][data-id=oscar]'); g.fill('#dlg2 [name=k1]', '11'); g.click('text=Salvar espécie'); g.wait_for_selector('#dlg2', state='hidden'); g.click('[data-a=especie][data-id=oscar]'); g.click('#dlg2 [data-orig]'); assert g.evaluate(L + ".especies.length") == 1
        # ficha técnica e fotos, com cópia e restauração
        from PIL import Image; Image.new('RGB', (2400, 1600), '#1473B8').save('/tmp/f1.png'); Image.new('RGB', (900, 1200), '#F5C400').save('/tmp/f2.jpg')
        g.goto(URL + '#especies'); foto('12-especies'); g.fill('#bt', 'indonesia'); assert 'Banggai' in g.inner_text('#tb') and 'Oscar' not in g.inner_text('#tb')
        g.click('#tb >> text=Cardinal de Banggai'); g.wait_for_selector('.dados'); assert not g.is_visible('[data-fotos]'); assert 'Apogonidae' in g.inner_text('main'); g.click('text=Editar ficha e fotos')
        g.select_option('#dlg2 [name=iucn]', 'EN'); g.fill('#dlg2 [name=iucnAno]', '2007'); g.set_input_files('#af', ['/tmp/f1.png', '/tmp/f2.jpg']); g.wait_for_function("document.querySelectorAll('#dlg2 figure').length==2"); g.fill('[data-leg="0"]', 'Foto: <b>Axia</b>')
        g.screenshot(path=f'{OUT}/{nome}-13-edficha.png'); g.click('text=Salvar espécie'); g.wait_for_selector('main .fotos img'); assert 'Em perigo' in g.inner_text('main') and g.locator('main .fotos img').count() == 2
        assert g.evaluate("(async()=>{const i=document.querySelector('main .fotos img');await i.decode();return Math.max(i.naturalWidth,i.naturalHeight)})()") <= 1280; foto('14-ficha')
        g.click('[data-f="0"]'); g.click('#dlg2 >> text=Fechar')
        g.goto(URL + '#dados')
        with g.expect_download() as d: g.click('text=Baixar cópia')
        cp = d.value.path(); g.evaluate("localStorage.clear(); new Promise(r=>{const q=indexedDB.open('cururu-fotos');q.onsuccess=()=>{const t=q.result.transaction('fotos','readwrite');t.objectStore('fotos').clear();t.oncomplete=r}})")
        g.reload(); g.set_input_files('#arq', cp); g.wait_for_function("JSON.parse(localStorage.cururu||'{}').especies?.length==2"); g.goto(URL + '#especie/banggai'); g.wait_for_selector('main .fotos img'); assert g.locator('main .fotos img').count() == 2
        g.click('text=Editar ficha e fotos'); g.wait_for_selector('#dlg2 figure'); g.click('[data-tira="1"]'); g.click('text=Salvar espécie'); g.wait_for_selector('#dlg2', state='hidden'); g.wait_for_timeout(300); assert g.locator('main .fotos img').count() == 1
        # excluir tanque pelo cartão
        g.goto(URL + '#tanques'); g.click('article [data-a=excluir]'); assert g.evaluate(L + ".tanques.length") == 0 and g.evaluate(L + ".regs.length") == 0 and 'primeiro tanque' in g.inner_text('main')
        # quem usava o Barracuda: redireciona e traz os dados
        g.evaluate("localStorage.clear(); localStorage.barracuda = JSON.stringify({v:1,seq:1,tanques:[{id:'a1',cod:'T-01',nome:'Antigo',tipo:'doce',vol:100,especies:[],khRep:0}],regs:[],especies:[],cfg:{}})")
        g.goto('http://localhost:8123/barracuda/#tanques'); g.wait_for_url('**/cururu/**'); assert 'Antigo' in g.inner_text('main')
        g.wait_for_function('navigator.serviceWorker.controller'); g.reload(); time.sleep(1); c.set_offline(True); g.reload(); assert g.locator('.card').count() >= 1, 'offline'
        assert not erros, erros; print(nome, 'OK')
    b.close()
finally: srv.kill()
