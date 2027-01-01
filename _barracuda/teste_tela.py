# python3 _barracuda/teste_tela.py  (a partir da raiz do repositório)
import subprocess, time, os, sys
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/telas'; os.makedirs(OUT, exist_ok=True)
srv = subprocess.Popen(['python3', '-m', 'http.server', '8123'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
URL = 'http://localhost:8123/barracuda/'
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
        g.click('text=Medir e corrigir'); g.fill('[name=ph]', '7,4'); g.fill('[name=kh]', '4,6'); g.click('text=Salvar medição'); g.wait_for_selector('.graf svg')
        g.reload(); assert g.locator('.graf').count() == 2
        with g.expect_download() as d: g.click('text=Baixar planilha')
        t = open(d.value.path(), encoding='utf-8-sig').read(); assert '"7,2"' in t and 'etapa 1' in t, t
        g.goto(URL + '#corrigir/avulso'); g.click('.seg label:has-text("Salgada")'); g.fill('[name=ph]', '7,7'); g.fill('[name=kh]', '8,5'); foto('4-salgado'); assert 'Não use elevador' in g.inner_text('main')
        g.fill('[name=ph]', '77'); assert 'Confira os dados' in g.inner_text('main')
        g.goto(URL + '#ferramentas'); foto('5-ferramentas'); g.goto(URL + '#dados'); foto('6-dados')
        with g.expect_download() as d: g.click('text=Baixar cópia')
        copia = d.value.path(); g.evaluate('localStorage.clear()'); g.reload(); g.set_input_files('#arq', copia); g.wait_for_function("JSON.parse(localStorage.barracuda||'{}').regs?.length==3")
        g.evaluate('localStorage.clear()'); g.goto(URL + '#tanques'); g.reload(); g.click('text=Ver com um tanque de exemplo'); g.wait_for_selector('.graf svg'); g.hover('.graf svg'); foto('7-exemplo')
        g.click('#tema'); foto('8-escuro'); g.goto(URL + '#tanques'); foto('9-tanques')
        g.wait_for_function('navigator.serviceWorker.controller'); g.reload(); time.sleep(.5); c.set_offline(True); g.reload(); assert g.locator('.card').count() >= 1, 'offline'
        assert not erros, erros; print(nome, 'OK')
    b.close()
finally: srv.kill()
