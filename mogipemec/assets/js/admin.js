/* Painel de demonstração do site Mogipemec. Grava em localStorage (vp_demo). */
(function () {
  'use strict';
  var PFX = window.VP_PREFIXO || '';
  function ler(k, d) { try { var v = localStorage.getItem(PFX + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function gravar(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(function () { el.classList.remove('on'); }, 2400); }

  var P = window.VP_PADRAO;
  function atual() {
    var o = ler('vp_demo', {});
    var c = JSON.parse(JSON.stringify(P.config)); if (o.config) for (var k in o.config) c[k] = o.config[k];
    return { config: c, lojas: o.lojas || JSON.parse(JSON.stringify(P.lojas)), produtos: o.produtos || JSON.parse(JSON.stringify(P.produtos)), journal: o.journal || JSON.parse(JSON.stringify(window.VP_JOURNAL || [])) };
  }
  function salvar(parte, valor, descricao) {
    var o = ler('vp_demo', {});
    if (parte === 'config') { o.config = o.config || {}; for (var k in valor) o.config[k] = valor[k]; } else o[parte] = valor;
    gravar('vp_demo', o);
    var h = ler('vp_hist', []); h.unshift({ quando: new Date().toLocaleString('pt-BR'), oque: descricao }); gravar('vp_hist', h.slice(0, 100));
    toast('Salvo. Abra o site para ver a mudança.');
  }
  var verSite = '<a class="btn btn-amarelo" href="../" target="_blank" rel="noopener">Ver o site</a>';
  function cab(t) { return '<div class="area-topo"><h1>' + t + '</h1>' + verSite + '</div>'; }

  var abas = {
    inicio: function () {
      var d = atual(), ativos = d.produtos.filter(function (p) { return p.ativo; }).length;
      var cont = ler('vp_contatos', []);
      return cab('Visão geral') +
        '<div class="kpis"><div><b>' + ativos + '</b>produtos ativos</div><div><b>' + d.lojas.length + '</b>lojas</div><div><b>' + cont.length + '</b>contatos e cadastros</div><div><b>' + ler('vp_hist', []).length + '</b>alterações registradas</div></div>' +
        '<div class="painel-card"><h2>O que dá para fazer aqui</h2><p class="nota" style="margin:0">Trocar o título e o texto do banner, editar o Quem somos, horários e telefones das lojas, ativar ou ocultar produtos, ajustar preços, escolher a vitrine da home e ver os cadastros de oficinas e mensagens de contato. Cada alteração fica registrada no histórico.</p></div>' +
        '<div class="painel-card"><h2>Na versão final</h2><p class="nota" style="margin:0">O painel roda no servidor com banco de dados: login com 2FA, perfis de usuário, imagens de banner por dispositivo (computador, tablet e celular), importação de produtos do ERP, pedidos da loja virtual e auditoria completa, como no painel da Tantto.</p></div>';
    },
    banner: function () {
      var c = atual().config;
      return cab('Banner da home') +
        '<div class="painel-card"><div class="campos">' +
        '<label class="full">Título (use Enter para quebrar a linha)<textarea id="bTitulo" style="min-height:90px">' + esc(c.heroTitulo) + '</textarea></label>' +
        '<label class="full">Texto de apoio<textarea id="bTexto" style="min-height:90px">' + esc(c.heroTexto) + '</textarea></label>' +
        '<label class="full">Faixa amarela do topo<input id="bFaixa" value="' + esc(c.faixaTopo) + '"></label>' +
        '</div><p style="margin-top:16px"><button class="btn btn-preto" type="button" id="bSalvar">Salvar banner</button></p></div>' +
        '<div class="painel-card"><h2>Prévia</h2><div class="prev"><h3 id="bPrev">' + esc(c.heroTitulo) + '</h3><p id="bPrevT">' + esc(c.heroTexto) + '</p></div></div>';
    },
    textos: function () {
      var c = atual().config;
      return cab('Textos') + '<div class="painel-card"><div class="campos"><label class="full">Quem somos<textarea id="tQuem" style="min-height:260px">' + esc(c.quemSomos) + '</textarea></label></div><p style="margin-top:16px"><button class="btn btn-preto" type="button" id="tSalvar">Salvar texto</button></p></div>';
    },
    lojas: function () {
      var l = atual().lojas;
      return cab('Lojas') + l.map(function (x, i) {
        return '<div class="painel-card"><h2>' + esc(x.nome) + '</h2><div class="campos">' +
          '<label>Endereço<input data-l="' + i + '" data-c="endereco" value="' + esc(x.endereco) + '"></label>' +
          '<label>CEP<input data-l="' + i + '" data-c="cep" value="' + esc(x.cep) + '"></label>' +
          '<label>Telefone<input data-l="' + i + '" data-c="telefone" value="' + esc(x.telefone) + '"></label>' +
          '<label>WhatsApp (com DDI e DDD)<input data-l="' + i + '" data-c="whatsapp" inputmode="numeric" value="' + esc(x.whatsapp || '') + '"></label>' +
          '<label>E-mail<input data-l="' + i + '" data-c="email" value="' + esc(x.email) + '"></label>' +
          '<label class="full">Horário de atendimento<input data-l="' + i + '" data-c="horario" value="' + esc(x.horario) + '"></label>' +
          '<label class="full">Destaque da loja (opcional, aparece em faixa preta no cartão)<input data-l="' + i + '" data-c="destaque" value="' + esc(x.destaque || '') + '"></label>' +
          '</div></div>';
      }).join('') + '<button class="btn btn-preto" type="button" id="lSalvar">Salvar lojas</button>';
    },
    produtos: function () {
      var d = atual(), cats = {}; P.categorias.forEach(function (c) { cats[c.id] = c.nome; });
      return cab('Produtos') +
        '<div class="painel-card"><p class="nota" style="margin-top:0">Ative ou oculte produtos e ajuste nome e preço. Preço vazio mostra "Consulte" no site. Na versão final os produtos chegam do ERP e aqui se completa foto, categoria e aplicação.</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Ativo</th><th>Código</th><th>Produto</th><th>Linha</th><th>Preço (R$)</th></tr></thead><tbody>' +
        d.produtos.map(function (p, i) {
          return '<tr><td><label class="chave"><input type="checkbox" data-p="' + i + '" data-c="ativo"' + (p.ativo ? ' checked' : '') + ' aria-label="Ativo: ' + esc(p.nome) + '"><span></span></label></td><td>' + esc(p.codigo) + '</td><td><input data-p="' + i + '" data-c="nome" value="' + esc(p.nome) + '" aria-label="Nome do produto"></td><td>' + esc(cats[p.cat]) + '</td><td><input data-p="' + i + '" data-c="preco" inputmode="decimal" value="' + (p.preco == null ? '' : String(p.preco).replace('.', ',')) + '" placeholder="Consulte" aria-label="Preço"></td></tr>';
        }).join('') + '</tbody></table></div><p style="margin-top:16px"><button class="btn btn-preto" type="button" id="pSalvar">Salvar produtos</button></p></div>';
    },
    vitrine: function () {
      var d = atual(), sel = d.config.destaques;
      return cab('Vitrine da home') + '<div class="painel-card"><p class="nota" style="margin-top:0">Escolha até 4 produtos para a seção "Na vitrine" da página inicial.</p><div class="campos">' +
        d.produtos.filter(function (p) { return p.ativo; }).map(function (p) { return '<label style="flex-direction:row;align-items:center;gap:10px;font-weight:500"><input type="checkbox" data-v="' + p.id + '"' + (sel.indexOf(p.id) > -1 ? ' checked' : '') + ' style="min-height:0;width:18px;height:18px">' + esc(p.nome) + '</label>'; }).join('') +
        '</div><p style="margin-top:16px"><button class="btn btn-preto" type="button" id="vSalvar">Salvar vitrine</button></p></div>';
    },
    contatos: function () {
      var c = ler('vp_contatos', []);
      return cab('Contatos e cadastros') + '<div class="painel-card">' + (c.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Quando</th><th>Tipo</th><th>Dados</th></tr></thead><tbody>' +
        c.map(function (x) { return '<tr><td>' + esc(x.quando) + '</td><td>' + (x.tipo === 'oficina' ? 'Cadastro de oficina' : 'Contato') + '</td><td>' + Object.keys(x.dados).map(function (k) { return '<b>' + esc(k) + ':</b> ' + esc(x.dados[k]); }).join('<br>') + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<p class="nota" style="margin:0">Nenhum envio ainda. Preencha o formulário de Contato ou de Oficinas no site e volte aqui.</p>') + '</div>';
    },
    config: function () {
      var c = atual().config;
      return cab('Configurações') + '<div class="painel-card"><div class="campos">' +
        '<label class="full">WhatsApp principal, usado no botão flutuante e no banner (com DDI e DDD)<input id="cSJC" value="' + esc(c.whatsappSJC) + '" inputmode="numeric"></label>' +
        '</div><p style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap"><button class="btn btn-preto" type="button" id="cSalvar">Salvar configurações</button><button class="btn btn-borda-preta" type="button" id="cReset">Restaurar tudo ao padrão</button></p></div>';
    },
    journal: function () {
      var j = atual().journal;
      return cab('Journal') +
        '<div class="painel-card"><p class="nota" style="margin-top:0">Ative ou oculte artigos e edite os textos. No texto, cada parágrafo é uma linha; comece com ## para um subtítulo e com • para um item de lista. Use {loja} para o nome da empresa.</p><p><button class="btn btn-preto" type="button" id="jNovo">Novo artigo</button></p></div>' +
        j.map(function (a, i) {
          return '<div class="painel-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px"><h2 style="margin:0">' + esc(a.titulo || 'Novo artigo') + '</h2><label class="chave"><input type="checkbox" data-j="' + i + '" data-c="ativo"' + (a.ativo ? ' checked' : '') + ' aria-label="Publicado"><span></span></label></div><div class="campos">' +
            '<label class="full">Título<input data-j="' + i + '" data-c="titulo" value="' + esc(a.titulo) + '"></label>' +
            '<label>Assunto<input data-j="' + i + '" data-c="categoria" value="' + esc(a.categoria) + '"></label>' +
            '<label>Data<input type="date" data-j="' + i + '" data-c="data" value="' + esc(a.data) + '"></label>' +
            '<label class="full">Endereço da imagem de capa<input data-j="' + i + '" data-c="img" value="' + esc(a.img) + '"></label>' +
            '<label class="full">Resumo<textarea data-j="' + i + '" data-c="resumo" style="min-height:70px">' + esc(a.resumo) + '</textarea></label>' +
            '<label class="full">Texto<textarea data-j="' + i + '" data-c="corpo" style="min-height:220px">' + esc((a.corpo || []).join('\n')) + '</textarea></label>' +
            '</div></div>';
        }).join('') + '<button class="btn btn-preto" type="button" id="jSalvar">Salvar Journal</button>';
    },
    historico: function () {
      var h = ler('vp_hist', []);
      return cab('Histórico') + '<div class="painel-card">' + (h.length ? '<ul class="hist" style="list-style:none;padding:0;margin:0">' + h.map(function (x) { return '<li><b>' + esc(x.quando) + '</b> · ' + esc(x.oque) + '</li>'; }).join('') + '</ul>' : '<p class="nota" style="margin:0">Nenhuma alteração registrada.</p>') + '</div>';
    }
  };

  function liga(aba) {
    if (aba === 'banner') {
      var t = $('#bTitulo'), x = $('#bTexto');
      t.addEventListener('input', function () { $('#bPrev').textContent = t.value; });
      x.addEventListener('input', function () { $('#bPrevT').textContent = x.value; });
      $('#bSalvar').addEventListener('click', function () { salvar('config', { heroTitulo: t.value, heroTexto: x.value, faixaTopo: $('#bFaixa').value }, 'Banner da home alterado'); });
    }
    if (aba === 'textos') $('#tSalvar').addEventListener('click', function () { salvar('config', { quemSomos: $('#tQuem').value }, 'Texto Quem somos alterado'); });
    if (aba === 'journal') {
      function coleta() {
        var j = atual().journal;
        $$('[data-j]').forEach(function (i) {
          var o = j[+i.getAttribute('data-j')], c = i.getAttribute('data-c');
          if (c === 'ativo') o.ativo = i.checked; else if (c === 'corpo') o.corpo = i.value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean); else o[c] = i.value;
        });
        return j;
      }
      $('#jSalvar').addEventListener('click', function () { salvar('journal', coleta(), 'Journal alterado'); });
      $('#jNovo').addEventListener('click', function () {
        var j = coleta(); j.unshift({ id: 'artigo-' + Date.now(), categoria: 'Dicas', data: new Date().toISOString().slice(0, 10), ativo: false, img: 'assets/img/banner-lampadas.jpg', titulo: 'Novo artigo', resumo: '', corpo: [] });
        salvar('journal', j, 'Novo artigo criado (oculto até ser ativado)'); abrir('journal');
      });
    }
    if (aba === 'lojas') $('#lSalvar').addEventListener('click', function () {
      var l = atual().lojas; $$('[data-l]').forEach(function (i) { l[+i.getAttribute('data-l')][i.getAttribute('data-c')] = i.value; });
      salvar('lojas', l, 'Dados das lojas alterados');
    });
    if (aba === 'produtos') $('#pSalvar').addEventListener('click', function () {
      var p = atual().produtos;
      $$('[data-p]').forEach(function (i) {
        var o = p[+i.getAttribute('data-p')], c = i.getAttribute('data-c');
        if (c === 'ativo') o.ativo = i.checked;
        else if (c === 'preco') { var v = i.value.trim().replace(/\./g, '').replace(',', '.'); o.preco = v && !isNaN(+v) ? +v : null; }
        else o[c] = i.value;
      });
      salvar('produtos', p, 'Produtos alterados');
    });
    if (aba === 'vitrine') $('#vSalvar').addEventListener('click', function () {
      var ids = $$('[data-v]').filter(function (i) { return i.checked; }).map(function (i) { return i.getAttribute('data-v'); });
      if (ids.length > 4) { toast('Escolha no máximo 4 produtos'); return; }
      salvar('config', { destaques: ids }, 'Vitrine da home alterada');
    });
    if (aba === 'config') {
      $('#cSalvar').addEventListener('click', function () { salvar('config', { whatsappSJC: $('#cSJC').value.replace(/\D/g, '') }, 'WhatsApp principal alterado'); });
      $('#cReset').addEventListener('click', function () { localStorage.removeItem(PFX + 'vp_demo'); localStorage.removeItem(PFX + 'vp_hist'); toast('Site restaurado ao padrão'); abrir('inicio'); });
    }
  }
  function abrir(aba) {
    $$('.lateral [data-aba]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-aba') === aba); });
    $('#area').innerHTML = abas[aba](); liga(aba); $('#area').scrollTop = 0;
  }
  function entrar() { sessionStorage.setItem(PFX + 'vp_adm', '1'); $('#telaLogin').hidden = true; $('#telaPainel').hidden = false; abrir('inicio'); }
  $('#entrar').addEventListener('click', entrar);
  $('#sair').addEventListener('click', function () { sessionStorage.removeItem(PFX + 'vp_adm'); location.reload(); });
  $$('.lateral [data-aba]').forEach(function (b) { b.addEventListener('click', function () { abrir(b.getAttribute('data-aba')); }); });
  if (sessionStorage.getItem(PFX + 'vp_adm')) entrar();
})();
