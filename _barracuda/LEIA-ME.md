---
titulo: BARRACUDA
tags: [axia, projeto, barracuda, aquarismo]
status: v1.0 publicada, aguardando validação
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
| `barracuda/barracuda.css` | Visual (mesma identidade da Axia, claro e escuro) |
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

## Próximas etapas sugeridas
- [ ] Histórico na nuvem com o login do portal da Axia (mesmos tanques no PC e no celular)
- [ ] GH, nitrito, nitrato, fosfato, cálcio e magnésio, com gráficos
- [ ] Etiqueta com QR code por tanque, abrindo direto na medição
- [ ] Fotos do tanque no histórico
