/* NChaves – recursos comuns: redes sociais, WhatsApp, cookies (LGPD) e Analytics com consentimento.
   Inclua no fim do <body>: <script src="(caminho)/assets/nch.js" data-raiz="(caminho até /nchaves/)"></script> */
(function(){
'use strict';
var CONFIG={
  whatsapp:'5511993603158',            /* confirmar se este celular é o WhatsApp da NChaves */
  whatsappMsg:'Olá! Vim pelo site da NChaves e gostaria de falar sobre perícia médica.',
  facebook:'https://www.facebook.com/NC-Group-Nchaves-e-NCCO-2259061171039847/',
  instagram:'https://www.instagram.com/nchavesperitos/',   /* criar/confirmar o @ */
  linkedin:'https://www.linkedin.com/company/nchavesperitos/', /* criar/confirmar a página */
  ga4:'',                               /* ex.: G-XXXXXXX — só carrega com consentimento */
  chave:'nch_cookies_v1'
};
var me=document.currentScript, raiz=(me&&me.dataset.raiz)||'./';
var ICON={
 facebook:'<path d="M14 8.5V6.8c0-.8.2-1.3 1.4-1.3H17V2.3c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.5-4 4.1v2.2H8v3.4h2.6V22H14v-10.1h2.7l.4-3.4H14z"/>',
 instagram:'<path d="M12 7.2A4.8 4.8 0 1 0 12 16.8 4.8 4.8 0 1 0 12 7.2zm0 7.9a3.1 3.1 0 1 1 0-6.2 3.1 3.1 0 0 1 0 6.2zM17 5.8a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2z"/><path d="M16.3 2H7.7A5.7 5.7 0 0 0 2 7.7v8.6A5.7 5.7 0 0 0 7.7 22h8.6a5.7 5.7 0 0 0 5.7-5.7V7.7A5.7 5.7 0 0 0 16.3 2zm4 14.3a4 4 0 0 1-4 4H7.7a4 4 0 0 1-4-4V7.7a4 4 0 0 1 4-4h8.6a4 4 0 0 1 4 4v8.6z"/>',
 linkedin:'<path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.5h4v12H3v-12zm7 0h3.8v1.7h.1c.5-1 1.8-2 3.8-2 4 0 4.8 2.6 4.8 6.1v6.2h-4v-5.5c0-1.3 0-3-1.8-3s-2.1 1.4-2.1 2.9v5.6h-4v-12z"/>',
 whatsapp:'<path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/>'
};
var NOME={facebook:'Facebook',instagram:'Instagram',linkedin:'LinkedIn',whatsapp:'WhatsApp'};
function url(r){return r==='whatsapp'?'https://wa.me/'+CONFIG.whatsapp+'?text='+encodeURIComponent(CONFIG.whatsappMsg):CONFIG[r]}
function svg(r){return '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">'+ICON[r]+'</svg>'}

var css=''
+'.nch-soc{display:flex;gap:8px;align-items:center}'
+'.nch-soc a{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:inherit;background:color-mix(in srgb,currentColor 12%,transparent);text-decoration:none;transition:background .2s}'
+'.nch-soc a:hover{background:#04A752;color:#fff}'
+'.nch-wa{position:fixed;right:18px;bottom:86px;z-index:60;width:58px;height:58px;border-radius:50%;background:#25D366;color:#fff;display:grid;place-items:center;box-shadow:0 10px 30px #0005}'
+'.nch-wa svg{width:30px;height:30px}'
+'#nch-ck{position:fixed;left:16px;bottom:16px;z-index:70;max-width:460px;background:#fff;color:#12201A;border-radius:18px;padding:20px;box-shadow:0 20px 60px #0006;font:15px/1.5 Inter,system-ui,sans-serif}'
+'#nch-ck h3{font:700 17px Montserrat,Inter,sans-serif;margin:0 0 6px}#nch-ck p{margin:0 0 14px;color:#4E5A54}'
+'#nch-ck a{color:#0B6B37;font-weight:600}'
+'#nch-ck .b{display:flex;flex-wrap:wrap;gap:8px}'
+'#nch-ck button{min-height:44px;padding:0 16px;border-radius:999px;border:0;font:600 14px Inter,system-ui,sans-serif;cursor:pointer;background:#E8F1EC;color:#0E3B2A}'
+'#nch-ck button.p{background:#04A752;color:#fff}'
+'#nch-ck label{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid #E3EAE6;font-size:14px}'
+'#nch-ck input{width:20px;height:20px;accent-color:#04A752;margin-top:2px;flex:none}'
+'#nch-ck small{display:block;color:#4E5A54}'
+'@media(max-width:600px){#nch-ck{left:10px;right:10px;bottom:10px;max-width:none}.nch-wa{bottom:80px;right:12px}}';
var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);

/* Ícones das redes: qualquer elemento com data-social="facebook instagram linkedin whatsapp" */
document.querySelectorAll('[data-social]').forEach(function(el){
  var redes=(el.dataset.social||'facebook instagram linkedin whatsapp').split(/\s+/);
  el.classList.add('nch-soc');
  el.innerHTML=redes.filter(function(r){return ICON[r]}).map(function(r){
    return '<a href="'+url(r)+'" target="_blank" rel="noopener" aria-label="NChaves no '+NOME[r]+'" title="'+NOME[r]+'">'+svg(r)+'</a>'}).join('');
});
/* Botão flutuante do WhatsApp (desligue com data-wa="nao" no <script>) */
if(!me||me.dataset.wa!=='nao'){
  var wa=document.createElement('a');wa.className='nch-wa';wa.href=url('whatsapp');wa.target='_blank';wa.rel='noopener';
  wa.setAttribute('aria-label','Falar com a NChaves pelo WhatsApp');wa.innerHTML=svg('whatsapp');document.body.appendChild(wa);
}

/* Consentimento de cookies (LGPD) */
function ler(){try{return JSON.parse(localStorage.getItem(CONFIG.chave)||'null')}catch(e){return null}}
function gravar(analytics){var v={necessarios:true,analytics:!!analytics,data:new Date().toISOString()};
  try{localStorage.setItem(CONFIG.chave,JSON.stringify(v))}catch(e){} aplicar(v);fechar();}
function aplicar(v){
  if(!v||!v.analytics||!CONFIG.ga4||window.__nchGA)return;
  window.__nchGA=1;var s=document.createElement('script');s.async=true;
  s.src='https://www.googletagmanager.com/gtag/js?id='+CONFIG.ga4;document.head.appendChild(s);
  window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};
  gtag('js',new Date());gtag('config',CONFIG.ga4,{anonymize_ip:true});
}
function fechar(){var b=document.getElementById('nch-ck');if(b)b.remove()}
function abrir(pref){
  fechar();var v=ler()||{analytics:false};
  var d=document.createElement('div');d.id='nch-ck';d.setAttribute('role','dialog');d.setAttribute('aria-label','Preferências de cookies');
  d.innerHTML='<h3>Sua privacidade</h3><p>Usamos cookies necessários para o site funcionar e, com a sua permissão, cookies de medição para melhorar o atendimento. Veja a <a href="'+raiz+'privacidade/index.html">Política de Privacidade e Cookies</a>.</p>'
   +(pref?'<label><input type="checkbox" checked disabled><span><b>Necessários</b><small>Lembram suas escolhas e mantêm o site seguro. Sempre ativos.</small></span></label>'
     +'<label><input type="checkbox" id="nch-an"'+(v.analytics?' checked':'')+'><span><b>Medição (Google Analytics)</b><small>Estatísticas anônimas de visitas e páginas mais vistas.</small></span></label>':'')
   +'<div class="b">'+(pref?'<button class="p" data-a="salvar">Salvar escolhas</button>':'<button class="p" data-a="todos">Aceitar todos</button><button data-a="nec">Só necessários</button><button data-a="pref">Preferências</button>')+'</div>';
  document.body.appendChild(d);
  d.addEventListener('click',function(e){var a=e.target.dataset&&e.target.dataset.a;if(!a)return;
    if(a==='todos')gravar(true);else if(a==='nec')gravar(false);else if(a==='pref')abrir(true);
    else if(a==='salvar')gravar(document.getElementById('nch-an').checked);});
  var f=d.querySelector('button');if(f)f.focus({preventScroll:true});
}
document.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('[data-cookies]');if(t){e.preventDefault();abrir(true)}});
var atual=ler();if(atual)aplicar(atual);else abrir(false);
window.NChaves={config:CONFIG,cookies:abrir};
})();
