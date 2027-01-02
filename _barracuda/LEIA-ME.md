---
titulo: BARRACUDA
tags: [axia, projeto, barracuda, aquarismo]
status: v1.1 publicada (identidade Selva Viva), aguardando validação
endereco: https://www.axiasuporte.com.br/barracuda/
repositorio: axia-77/AXIA, ramo gh-pages, pasta barracuda/
criado: 2027-01-01
---

# BARRACUDA: correção de pH e KH para aquários

Aplicativo web instalável (PC, Android e iPhone), sem servidor e sem custo. Funciona sem internet depois do primeiro acesso.

## Arquivos
| Arquivo | O que faz |
|---|---|
| `barracuda/index.html` | Página, menu e logo |
| `barracuda/barracuda.css` | Visual alinhado ao Projeto Selva Viva, claro e escuro |
| `barracuda/motor.js` | Todos os cálculos, sem tela |
| `barracuda/especies.js` | Faixas de pH, KH e temperatura por espécie |
| `barracuda/app.js` | Telas, histórico, gráficos, cópia e CSV |
| `barracuda/sw.js`, `manifest.webmanifest`, ícones | Instalação e uso sem internet |
| `_barracuda/` | Esta nota e os testes (não é publicada no site) |

## Cálculos
- **Doce**: `CO2 = 3 x KH x 10^(7 - pH)`. Confere com as 132 células da tabela de referência.
- **Salgado**: equilíbrio de carbonatos e boratos (Lueker 2000, Dickson 1990, Weiss 1974, Millero 1995). pH do medidor (NBS) = pH total + 0,13.
- **Doses por dKH em 100 L**: bicarbonato de sódio 3,00 g; carbonato de sódio 1,89 g; bicarbonato de potássio 3,57 g; hidróxido de cálcio 1,32 g.
- **Amônia tóxica**: Emerson 1975.
- **Limites por dia**: 0,2 de pH (ajustável de 0,1 a 0,3), 1 dKH (0,5 a 1,5), TPA de no máximo 25%.

## Decisões
- O KH é resolvido antes do pH. No doce, o plano não esvazia o KH abaixo de cerca de 2 dKH só para baixar o pH: completa com taninos.
- No salgado com KH normal e pH baixo, não indica dose: a causa é CO2 do ambiente.
- Dados ficam no aparelho (`localStorage`, chave `barracuda`). Cópia e transferência por arquivo `.json`.

## Testes
```
node _barracuda/teste_motor.js
python3 _barracuda/teste_tela.py
```

## Ao publicar mudança
Trocar `?v=` no `index.html` e no `sw.js`, e a data em `CACHE` no `sw.js`.

## Identidade visual (v1.1, 01/01/2027)
Alinhada ao Projeto Selva Viva (Taubaté): site projetoselvaviva.com.br e Instagram @projetoselvaviva.
- **Origem**: o site deles usa os verdes `#005824` e `#082E15`, Poppins, botões em pílula, céu e morros. Os posts usam títulos em tarja verde e amarela, blocos de data verdes e a curva verde no rodapé.
- **Cores**: mata `#005824`, mata fechada `#082E15`, folha `#2FB400`, céu `#DDEFFA`, píton `#F5C400`, água `#1473B8`. Gráficos: pH `#1473B8`, KH `#C4570C`.
- **Fontes**: Poppins (títulos e botões) e Barlow (texto e tabelas), guardadas em `barracuda/fontes/`.
- **Marca**: o nome sobre um bloco de água, com a barracuda recortada nele. Desenho próprio, gerado por `_barracuda/marca.py` e `marca2.py`.
- O logo, o slogan e as fotos do Selva Viva **não** são usados: dependem da autorização deles.
- Voltar à identidade da Axia: ramo `backup/barracuda-v1-identidade-axia`.

## Próximas etapas sugeridas
- [ ] Quarentena e entrada de animais (entrega voluntária): origem, data, água de chegada e aclimatação
- [ ] Histórico na nuvem com o login do portal da Axia (mesmos tanques no PC e no celular)
- [ ] GH, nitrito, nitrato, fosfato, cálcio e magnésio, com gráficos
- [ ] Etiqueta com QR code por tanque, abrindo direto na medição
- [ ] Fotos do tanque no histórico
