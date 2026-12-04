# Área do cliente Axia: configuração

Login único (Google ou link por e-mail) pelo Firebase Authentication. Cadastro de usuários e empresas no Firestore.
Sistemas em Apps Script validam o acesso com a biblioteca `AxiaAuth.gs`.

## Arquivos

| Arquivo | Para que serve |
| --- | --- |
| `/portal/index.html`, `/portal/portal.js`, `/assets/portal.css` | Página da Área do cliente (publicada em /portal/) |
| `/portal/firebase-config.js` | Dados do app da Web do Firebase (preencher) |
| `_portal/firestore.rules` | Regras de segurança do Firestore (colar no console) |
| `_portal/AxiaAuth.gs` | Biblioteca de acesso para os sistemas Apps Script |
| `_portal/Exemplo_Codigo.gs` | Exemplo de `doGet` protegido |

## Passo a passo no Firebase (projeto `axia-portal`, conta contato@axiasuporte.com.br)

1. Criar o projeto `axia-portal` (Google Analytics pode ficar desligado).
2. Authentication > Começar > ativar **Google** e **E-mail/senha** com **Link de e-mail (login sem senha)**.
3. Authentication > Configurações > Domínios autorizados > adicionar `www.axiasuporte.com.br` e `axiasuporte.com.br`.
4. Firestore Database > Criar banco > modo de produção > local `southamerica-east1` (São Paulo).
5. Firestore > Regras > colar `firestore.rules` > Publicar.
6. Configurações do projeto > Seus apps > Web (`</>`) > apelido "Portal" > copiar `apiKey`, `messagingSenderId` e `appId` para `portal/firebase-config.js`.
7. Copiar a mesma `apiKey` para `AXIA_CONFIG.apiKey` em `AxiaAuth.gs`.

## Cadastro (pelo console do Firestore, até existir o painel admin)

Coleção `usuarios`, ID do documento = e-mail em minúsculas:

```
contato@axiasuporte.com.br  { nome: "Leonardo", empresaId: "axia", papel: "admin", ativo: true }
fulano@cliente.com.br       { nome: "Fulano", empresaId: "cliente-x", papel: "cliente", ativo: true }
```

Coleção `empresas`, ID do documento = `empresaId`:

```
cliente-x {
  nome: "Cliente X Ltda",
  chamadosUrl: "",                       // opcional: URL do SigaTI do cliente
  sistemas: [
    { id: "sigati", nome: "SigaTI", descricao: "Chamados e inventário",
      url: "https://script.google.com/macros/s/.../exec", cor: "#2BC4C4", auth: true }
  ]
}
```

`auth: true` só para sistemas que já usam a AxiaAuth. Sistemas sem ela abrem pelo link normal.
