# Leiaute XML IBS/CBS vigente e roteiro de homologação SEFAZ

**Frente:** LeMus (na foto da sessão da MuLeCa, chamado de LeMuZ)  
**Data da conferência:** 17/12/2026  
**Escopo:** NF-e/NFC-e, CT-e/CT-e OS/CT-e Simplificado e NFS-e nacional — grupos/campos IBS/CBS, CST/cClassTrib, gTribSN do Simples Nacional, datas por documento/regime e homologação com certificado A1.  
**Código:** nenhum código foi publicado nesta frente.

> **Honestidade sobre as fontes da equipe:** `~/workspace/hub-equipe/HUB.md` e `~/workspace/proactivity/2026-12-17-reforma-tributaria/auditoria-ibs-cbs.md`, citados na foto, **não existem neste workspace**. Eles pertencem a outra conta/sessão. Portanto, esta entrega **não leu a auditoria da MuLeCa** e não deve ser tratada como reconciliada com ela. Foi criado um HUB local mínimo apenas para registrar esta frente e esta entrega.

> **Regra de leitura das datas:** há três calendários diferentes e eles não podem ser misturados:
> 1. **Obrigatoriedade fiscal** de emitir com IBS/CBS — Atos Conjuntos RFB/CGIBS nº 4/2026 e nº 7/2026.
> 2. **Entrada do leiaute/schema e das regras de validação** em homologação/produção — Notas Técnicas de cada documento.
> 3. **Rejeição por ausência do grupo** — pode ter data própria e, em alguns documentos, ainda estava só em homologação ou como implementação futura na conferência.
>
> Antes de programar qualquer rejeição interna, conferir a NT vigente no portal do documento. As NTs mudaram várias vezes em 2026.

---

## 1. Resumo executivo

- **NF-e (55) e NFC-e (65):** NT 2025.002-RTC, versão **1.61** publicada em 09/12/2026. A v1.60 dividiu implantações restantes em **14/12/2026, 22/03/2027 e 26/04/2027**. Simples Nacional na NF-e/NFC-e: **NT 2026.005 v1.01**, campos e regras em produção desde **14/12/2026**; obrigatoriedade fiscal do Simples nesses documentos em **01/03/2027**.
- **CT-e (57), CT-e OS (67) e CT-e Simplificado:** grupo IBS/CBS criado pela NT 2025.001-RTC e ajustado pela NT 2026.002; valor líquido/total pela **NT 2026.004 v1.02** e Simples Nacional pela **NT 2026.005 v1.01**, ambas em produção em **14/12/2026**.
- **NFS-e nacional:** NT SE/CGNFS-e **009 v1.02**. Releases 1, 2 e 3 em produção desde **08/12/2026**, em endpoints v2 da Sefin Nacional e do ADN, somente com leiaute 1.02. Endpoints antigos seguem temporariamente com 1.01. Release 4, do Simples Nacional, prevista para **24/12/2026**. Recomendação oficial de adequação até **01/01/2027**.
- **CST/cClassTrib:** CST tem 3 dígitos; cClassTrib tem 6 e os três primeiros repetem o CST. A tabela oficial vigente é a do **Informe Técnico 2025.002 v1.71**, de 30/10/2026, com indicadores que dizem quais grupos são exigidos, permitidos ou proibidos. Não fixar uma lista de códigos no ERP sem versionar a tabela e sua vigência.
- **Simples Nacional:** NF-e/NFC-e e CT-e usam `tpRegimeIBSCBS` no emitente e `gTribSN` quando IBS/CBS ficam no Simples. NF-e/NFC-e também têm `cAtivSN` por item. NFS-e usa `opSimpNac`, `regApIBSCBSSN`, `cAtvSN`, `vReceitaBrutaSN` e `gTribSN` na nota gerada.
- **MEI:** na NF-e/NFC-e e no CT-e, não informa o grupo `IBSCBS` nas regras conferidas. Isso não elimina obrigações próprias do MEI em outros documentos; conferir o documento concreto.
- **Homologação no Paraná:** para NF-e/NFC-e, estabelecimento ativo no CAD/ICMS já tem acesso ao ambiente de homologação por ato de ofício, segundo a SEFA-PR. Produção exige autorização/credenciamento do sistema emissor pelo Receita/PR/UPD. O gargalo prático é ter **empresa piloto real, IE ativa, certificado A1 e-CNPJ, CSC da NFC-e e responsável técnico/software cadastrado**, não apenas montar XML.

---

## 2. Datas por documento e regime

### 2.1 Obrigatoriedade fiscal — Atos Conjuntos RFB/CGIBS nº 4/2026 e nº 7/2026

| Documento/operação | Regime regular | Simples Nacional | Observação |
|---|---:|---:|---|
| NF-e modelo 55 | 03/08/2026 | 01/03/2027 | Ato nº 7 adiou o Simples de 01/01/2027 para 01/03/2027. |
| NFC-e modelo 65 | 03/08/2026 | 01/03/2027 | Idem. |
| CT-e modelo 57 | 03/08/2026 | 01/03/2027 | Demais documentos do Simples fora das hipóteses de NFS-e de janeiro. |
| CT-e OS modelo 67 | 03/08/2026 | 01/03/2027 | Idem. |
| NFS-e — serviços gerais da lista da LC 116/2003, hipóteses principais | 01/10/2026 | 01/01/2027 nas alíneas “d” a “h” do art. 1º, III, do Ato nº 4 | Conferir a alínea do serviço; nem toda NFS-e do Simples é janeiro. |
| NFS-e — locações, condomínios, bens imateriais e demais serviços das alíneas “e” a “h” | 01/01/2027 | 01/01/2027 | Ato nº 7 moveu de 01/12/2026 para 01/01/2027. |
| NFS-e — plataformas digitais/serviços intermediados | 01/03/2027 | 01/03/2027 | Alínea “a”. |
| NFS-e — subitens 1.03, 1.05, 1.09 e 16.01 | 01/03/2027 | 01/03/2027 | Hospedagem/processamento de dados, licenciamento de software, conteúdo na internet e transporte coletivo municipal, conforme o ato. |

**Atenção:** a data de obrigatoriedade não significa automaticamente que o autorizador já rejeita a ausência do grupo em produção. Exemplo conferido: na NF-e/NFC-e, a rejeição 1115 por grupo `IBSCBS` ausente para CRT 3 estava em homologação e marcada como implementação futura em produção na NT 2025.002 v1.61, apesar da obrigatoriedade fiscal já ter começado para o regime regular. No CT-e, a rejeição 310 por ausência do grupo também estava só em homologação. Na NFS-e, a orientação conferida era de não rejeição apenas pela falta de IBS/CBS até 31/12/2026, sem que isso apague a desconformidade fiscal.

### 2.2 Leiaute e validação — datas técnicas

| Documento | Documento técnico | Homologação/teste | Produção | Ponto de atenção |
|---|---|---:|---:|---|
| NF-e/NFC-e | NT 2025.002-RTC v1.61 | Conforme pacote/schema vigente | Etapas da v1.60: 14/12/2026, 22/03/2027 e 26/04/2027 | v1.61 ajustou regras de validação. Homologação pode variar por UF/autorizador. |
| NF-e/NFC-e Simples | NT 2026.005 v1.01 | 26/10/2026 | 14/12/2026 | Evento de Tributação do Simples Nacional 412140 ficou como implementação futura. |
| CT-e/CT-e OS/Simplificado | NT 2026.004 v1.02 | Até 26/10/2026 | 14/12/2026 | Valor líquido, `vTPrestLiq`, total `vTotDFe` somando IBS/CBS a partir de 2027 e outras regras. |
| CT-e/CT-e OS/Simplificado Simples | NT 2026.005 v1.01 | Implantada; regras desde 16/11/2026 nas fontes conferidas | 14/12/2026 | Evento 412140 como implementação futura. |
| NFS-e nacional | NT 009 v1.02, releases 1–3 | Releases em Produção Restrita em 20/10, 24/11 e 07/12/2026 | 08/12/2026, endpoints v2 | Leiaute 1.02 só nos endpoints novos; 1.01 continua temporariamente nos antigos. |
| NFS-e nacional Simples | NT 009, release 4 | 24/12/2026 previsto | 24/12/2026 previsto | Campos do Simples e reflexo no DANFSe. Confirmar no portal na data. |

---

## 3. CST e cClassTrib — regra comum

A tabela oficial é o **Informe Técnico 2025.002**, versão **1.71** na conferência. Ela traz, para cada `cClassTrib`:

- CST correspondente;
- descrição e fundamentação na LC 214/2025;
- vigência;
- documentos em que o código pode ser usado;
- indicadores de grupos exigidos/permitidos/proibidos, como `gIBSCBS`, redução, diferimento, devolução, crédito presumido, tributação regular, compra governamental, monofásico e outros;
- indicadores de crédito presumido quando aplicável.

### Regras que o ERP precisa guardar

1. `CST`: 3 dígitos. Exemplos: `000` tributação integral; `200` hipóteses de alíquota reduzida e outras previstas na tabela; `400` isenção; `410` imunidade/não incidência; `620` tributação monofásica; `820` tributação em documento específico. **Não usar esta lista curta como domínio completo.**
2. `cClassTrib`: 6 dígitos; os três primeiros são o CST. Exemplo comum de venda integral: CST `000`, cClassTrib `000001` — mas nem toda operação do Simples ou de serviço usa esse código.
3. O par CST × cClassTrib precisa existir, estar vigente e ser permitido naquele documento. NFC-e aceita subconjunto bem menor que NF-e.
4. O indicador da tabela manda no XML: se exige `gIBSCBS`, informar base/alíquotas/valores; se proíbe, informar valores gera rejeição. CSTs sem tributação a declarar, como 400/410/820 nos casos previstos, levam só os códigos e os grupos expressamente permitidos.
5. Cadastro de produto/serviço/operação deve guardar **CST, cClassTrib, vigência, fonte da tabela e quem definiu** — contador/empresa. O sistema não deve adivinhar classificação tributária.
6. Atualizar a tabela por versão do Informe Técnico, com teste de códigos incluídos, alterados e encerrados. Não embutir alíquota de 2026 como regra permanente.

### Alíquotas de transição conferidas para o grupo regular

| Período | IBS UF `pIBSUF` | IBS município `pIBSMun` | CBS `pCBS` |
|---|---:|---:|---:|
| 2026 | 0,1000% | 0,0000% | 0,9000% |
| 2027–2028 | 0,0500% | 0,0500% | Alíquota de referência aplicável, com reduções/hipóteses da operação |

Não cravar a CBS de 2027 neste documento sem conferir a alíquota de referência e a hipótese concreta no ato da implementação. Fontes secundárias conferidas citavam valores diferentes conforme redução legal; a fonte que vale é a legislação/tabela vigente e a regra de validação da NT.

---

## 4. NF-e e NFC-e — NT 2025.002-RTC v1.61

### 4.1 Onde fica

Por item:

```text
det/imposto/IBSCBS
```

Totais:

```text
total/ICMSTot ... 
total/IBSCBSTot
total/vNFTot
```

O grupo do item convive, na transição, com ICMS, PIS, COFINS, ISS e demais grupos existentes. Não substituir CSOSN/CST do ICMS pelo CST IBS/CBS: são classificações diferentes.

### 4.2 Grupo principal do item

| Caminho | Campo/grupo | Conteúdo |
|---|---|---|
| `det/imposto/IBSCBS` | `CST` | CST IBS/CBS, 3 dígitos. |
| `det/imposto/IBSCBS` | `cClassTrib` | Classificação tributária, 6 dígitos. |
| `det/imposto/IBSCBS/gIBSCBS` | `vBC` | Base de cálculo comum do IBS e da CBS do item. |
| `.../gIBSCBS/gIBSUF` | `pIBSUF`, `vIBSUF` | Alíquota e valor do IBS estadual. |
| `.../gIBSCBS/gIBSMun` | `pIBSMun`, `vIBSMun` | Alíquota e valor do IBS municipal. |
| `.../gIBSCBS` | `vIBS` | Soma do IBS UF + IBS município, observados crédito presumido/devolução quando a regra mandar deduzir. |
| `.../gIBSCBS/gCBS` | `pCBS`, `vCBS` | Alíquota e valor da CBS. |

Exemplo estrutural de item integral em 2026, base de R$ 100,00:

```xml
<IBSCBS>
  <CST>000</CST>
  <cClassTrib>000001</cClassTrib>
  <gIBSCBS>
    <vBC>100.00</vBC>
    <gIBSUF>
      <pIBSUF>0.1000</pIBSUF>
      <vIBSUF>0.10</vIBSUF>
    </gIBSUF>
    <gIBSMun>
      <pIBSMun>0.0000</pIBSMun>
      <vIBSMun>0.00</vIBSMun>
    </gIBSMun>
    <vIBS>0.10</vIBS>
    <gCBS>
      <pCBS>0.9000</pCBS>
      <vCBS>0.90</vCBS>
    </gCBS>
  </gIBSCBS>
</IBSCBS>
```

Este exemplo prova estrutura, não enquadramento. Base, alíquota e código dependem da operação.

### 4.3 Subgrupos condicionais

Dentro de `gIBSUF`, `gIBSMun` e/ou `gCBS`, conforme a tabela CST/cClassTrib e a NT:

| Grupo | Uso |
|---|---|
| `gDif` | Diferimento: percentual e valor diferido, nos campos previstos para cada tributo. |
| `gDevTrib` / `vDevTrib` | Devolução de tributos/cashback, quando a hipótese exigir. Conferir a etapa da v1.60: houve retirada/ajuste de grupo de devolução da CBS na NF-e em etapa posterior. |
| `gRed` | Redução de alíquota: percentual de redução e alíquota efetiva (`pRedAliq`, `pAliqEfet`, conforme o subgrupo). |
| `gCredPres` | Crédito presumido dentro do tributo, quando aplicável: código/percentual/valor e condição suspensiva conforme a tabela. |

Outros grupos do item previstos na NT, somente nas hipóteses próprias:

- `IS`: Imposto Seletivo;
- `gTribRegular`: tributação regular quando a operação tem regime específico que exige demonstrar a tributação que seria devida;
- `gTribCompraGov`: compra governamental;
- `gIBSCBSMono`: monofásico de combustíveis;
- `gTransfCred`: transferência de crédito;
- `gAjusteCompet`: ajuste de competência;
- `gEstornoCred`: estorno de crédito;
- `gCredPresOper`: crédito presumido da operação, inclusive declaração de pagamento ao fornecedor quando exigida;
- `gCredPresIBSZFM`: crédito presumido de IBS da Zona Franca de Manaus, com vigência própria.

**Não gerar grupo opcional vazio.** A presença indevida é tão rejeitável quanto a ausência de grupo obrigatório.

### 4.4 Totais

`IBSCBSTot` soma os itens e traz, conforme o caso:

- `vBCIBSCBS`: total da base de cálculo — passou a opcional na v1.60, conferir schema vigente;
- `gIBS/gIBSUF`: diferimento, devolução e valor do IBS UF;
- `gIBS/gIBSMun`: diferimento, devolução e valor do IBS municipal;
- `gIBS/vIBS`: total do IBS;
- `gIBS/vCredPres` e `vCredPresCondSus`: crédito presumido do IBS, quando houver;
- `gCBS`: diferimento, devolução, `vCBS`, crédito presumido e condição suspensiva;
- `gTribSN/vIBSSN` e `gTribSN/vCBSSN`: totais do Simples, quando o item usa `gTribSN`;
- `vNFTot`: valor total da NF-e/NFC-e já considerando IBS, CBS e IS nas regras e datas da NT.

A fórmula de `vNFTot`, valor líquido do item/produto e pagamento teve NTs próprias e etapas em dezembro/2026 e 2027. Não reaproveitar `vNF` antigo sem ler a regra vigente da finalidade da nota.

### 4.5 Simples Nacional na NF-e/NFC-e — NT 2026.005 v1.01

Campos novos:

| Campo/grupo | Onde | Conteúdo |
|---|---|---|
| `tpRegimeIBSCBS` | Emitente, C21a | 1 = Simples com regime regular; 2 = regime normal com opção pendente pelo Simples CRT 1 sem regime regular; 3 = regime normal com opção pendente excesso de sublimite CRT 2 sem regime regular; 4 = regime normal com opção pendente pelo Simples com regime regular. Só informar nos casos previstos. |
| `cAtivSN` | Item/produto, I17d | Atividade do Simples do item: 01 revenda/industrialização Anexo I; 02 demais bens materiais sem ICMS Anexo I; 03 industrialização incentivada ZFM Anexo II; 04 demais bens materiais ZFM sem ICMS Anexo II; 90 operações não tributáveis. |
| `gTribSN/gIBSSN` | Item, dentro de `IBSCBS` | `pIBSSN` e `vIBSSN`: alíquota efetiva e valor do IBS no Simples. |
| `gTribSN/gCBSSN` | Item, dentro de `IBSCBS` | `pCBSSN` e `vCBSSN`: alíquota efetiva e valor da CBS no Simples. |
| `IBSCBSTot/gTribSN` | Totais | `vIBSSN` e `vCBSSN` somados. |

Preenchimento por enquadramento:

| Emitente | CRT | `tpRegimeIBSCBS` | `cAtivSN` | `gIBSCBS` | `gTribSN` |
|---|---:|---:|---|---|---|
| Simples sem regime regular | 1 | Não informar | Sim | Não informar | `gIBSSN` + `gCBSSN` |
| Simples excesso de sublimite sem regime regular | 2 | Não informar | Sim | Informar conforme CST, com CBS regular zerada | Só `gCBSSN` |
| Simples com regime regular | 1 ou 2 | 1 | Sim | Informar conforme CST | Não informar |
| Regime normal, opção pendente Simples CRT 1 sem regime regular | 3 | 2 | Sim | Conforme CST | `gIBSSN` + `gCBSSN` |
| Regime normal, opção pendente excesso de sublimite sem regime regular | 3 | 3 | Sim | Conforme CST, CBS regular zerada quando aplicável | Só `gCBSSN` |
| Regime normal, opção pendente Simples com regime regular | 3 | 4 | Sim | Conforme CST | Não informar |
| MEI | 4 | Não informar | Não | Não informar grupo `IBSCBS` | Não informar |

O cálculo de `pIBSSN`/`pCBSSN` depende da receita bruta acumulada, anexo/atividade e repartição do Simples. Isso é núcleo fiscal: não inventar percentual a partir do DAS total sem a matriz de cálculo validada pela equipe/contador.

---

## 5. CT-e, CT-e OS e CT-e Simplificado

### 5.1 Onde fica

Diferente da NF-e, não é por item de mercadoria. É um grupo da prestação, no fim do grupo de impostos:

```text
infCte/imp/IBSCBS
```

No CT-e Simplificado, os totais também têm `IBSCBSTot`, inclusive `gTribSN` quando aplicável.

### 5.2 Grupo principal

| Caminho | Campo/grupo | Conteúdo |
|---|---|---|
| `imp/IBSCBS` | `CST` | CST IBS/CBS da prestação, 3 dígitos. |
| `imp/IBSCBS` | `cClassTrib` | Classificação tributária, 6 dígitos. |
| `imp/IBSCBS` | `indDoacao` | Somente quando a prestação for doação, na hipótese prevista. |
| `imp/IBSCBS/gIBSCBS` | `vBC` | Base comum IBS/CBS. |
| `.../gIBSUF` | `pIBSUF`, `vIBSUF` | IBS estadual. |
| `.../gIBSMun` | `pIBSMun`, `vIBSMun` | IBS municipal. |
| `.../gIBSCBS` | `vIBS` | Total do IBS da prestação. |
| `.../gCBS` | `pCBS`, `vCBS` | CBS. |

Subgrupos condicionais seguem a mesma lógica da tabela: `gDif`, `gDevTrib`, `gRed`, crédito presumido (`gIBSCredPres`/`gCBSCredPres` nas versões conferidas), `gTribCompraGov` e demais hipóteses da NT. Conferir o nome exato no schema do modelo — CT-e, CT-e OS e Simplificado não devem ser tratados como cópia cega um do outro.

### 5.3 Valores da prestação e total

- `vTPrest`: valor da prestação sem incluir IBS/CBS na orientação vigente da NT 2026.004 v1.01/v1.02.
- `vTPrestLiq`: novo campo de valor líquido da prestação, sem tributos, criado pela NT 2026.004.
- `vTotDFe`: total do documento. Em 2026 repete o valor da prestação nas regras conferidas; a partir de 2027 soma IBS e CBS.
- `gMultaJuros`: CT-e de multa/juros referencia o CT-e original, hipótese própria da NT 2026.004.

Não somar IBS/CBS em `vTPrest` e também em `vTotDFe`: é o erro que a v1.01 da NT 2026.004 corrigiu.

### 5.4 Simples Nacional no CT-e — NT 2026.005 v1.01

Não há `cAtivSN` no CT-e nas fontes conferidas. Há:

- `tpRegimeIBSCBS` no emitente, valores 1 a 4 com o mesmo significado da NF-e;
- `IBSCBS/gTribSN/gIBSSN`: `pIBSSN`, `vIBSSN`;
- `IBSCBS/gTribSN/gCBSSN`: `pCBSSN`, `vCBSSN`;
- no CT-e Simplificado, `IBSCBSTot/gTribSN`: `vIBSSN`, `vCBSSN`.

| Emitente | `tpRegimeIBSCBS` | `gIBSCBS` | `gTribSN` |
|---|---:|---|---|
| Simples CRT 1 sem regime regular | Não informar | Não informar | IBS + CBS |
| Simples CRT 2 excesso de sublimite sem regime regular | Não informar | Conforme CST, CBS regular zerada | Só CBS |
| Simples CRT 1/2 com regime regular | 1 | Conforme CST | Não informar |
| Regime normal opção pendente CRT 1 sem regime regular | 2 | Conforme CST | IBS + CBS |
| Regime normal opção pendente excesso de sublimite sem regime regular | 3 | Conforme CST | Só CBS |
| Regime normal opção pendente com regime regular | 4 | Conforme CST | Não informar |
| MEI CRT 4 | Não informar | Não informar grupo `IBSCBS` | Não informar |

Alerta técnico: fontes de implementação apontaram que as regras 1101/1103 da NT do CT-e poderiam rejeitar em produção, desde 14/12/2026, CT-e do Simples sem `gTribSN`, embora a obrigatoriedade fiscal seja 01/03/2027. Confirmar no autorizador/homologação antes de liberar emissão real de transportadora do Simples.

---

## 6. NFS-e nacional — NT 009 v1.02

### 6.1 DPS declara, NFS-e completa

Na NFS-e nacional, o emitente envia a **DPS** e o sistema nacional gera a NFS-e. O emitente declara códigos e dados da operação; a Sefin Nacional/Calculadora de Tributos valida e devolve localidade de incidência, base, alíquotas e valores na nota gerada, conforme a NT 009.

Portanto, o ERP não deve montar a NFS-e final como se fosse NF-e. Ele monta a DPS, assina, envia ao endpoint correto e guarda a NFS-e retornada.

### 6.2 Grupo na DPS — leiaute 1.02

Estrutura essencial:

```xml
<infDPS>
  <!-- finNFSe e indDest mudaram de lugar na NT 009 -->
  <serv>
    <cServ>
      <cTribNac>...</cTribNac>
      <cNBS>...</cNBS>
    </cServ>
  </serv>
  <valores>
    <!-- vServPrest, vAjusteBC e tributos municipais conforme o caso -->
  </valores>
  <IBSCBS>
    <indFinal>0</indFinal>
    <cIndOp>100301</cIndOp>
    <valores>
      <trib>
        <CST>000</CST>
        <cClassTrib>000001</cClassTrib>
        <gIBSCBS>
          <!-- somente quando ind_gIBSCBS da tabela exigir -->
        </gIBSCBS>
      </trib>
    </valores>
  </IBSCBS>
</infDPS>
```

Mudanças de lugar na NT 009:

- `CST` e `cClassTrib` saem de `IBSCBS/valores/trib/gIBSCBS` e sobem para `IBSCBS/valores/trib`;
- `gIBSCBS` vira condicional: obrigatório quando o indicador da tabela `ind_gIBSCBS = 1`; proibido quando `= 0`;
- `cIndOp` também é condicional ao detalhamento; em CST sem tributação a declarar, como 400/410/820 nos casos previstos, não informar `gIBSCBS` nem `cIndOp`;
- `finNFSe`: finalidade da NFS-e — 0 regular, 1 crédito, 2 débito — sai do grupo IBS/CBS para a raiz do `infDPS`;
- `indDest` e grupo `dest`: saem do `IBSCBS` para a raiz do `infDPS`, depois do tomador;
- CNPJ passa a alfanumérico nos campos de CNPJ;
- deduções/reembolsos são unificados em `vAjusteBC`, com ajuste por percentual, valor ou documentos `docAjusteBC`;
- notas de ajuste de IBS/CBS usam finalidade de crédito/débito e grupo próprio de ajuste;
- novos fatos geradores: locação de bens móveis/imóveis, condomínio e bens imateriais, códigos 99.02 a 99.05;
- chave/ID da NFS-e passa a incluir série da DPS e código aleatório alfanumérico de 4 posições, conforme item 2.17 e release correspondente.

### 6.3 Códigos que precisam combinar

| Campo | Tamanho | Função |
|---|---:|---|
| `cTribNac` | Conforme tabela nacional | Código de tributação nacional do serviço. |
| `cNBS` | 9 dígitos | Nomenclatura Brasileira de Serviços: qual é o serviço. |
| `cIndOp` | 6 dígitos | Indicador da operação/local de incidência do IBS, baseado no art. 11 da LC 214/2025. |
| `CST` | 3 dígitos | Situação tributária IBS/CBS. |
| `cClassTrib` | 6 dígitos | Hipótese legal do tratamento tributário. |
| `indFinal` | 1 dígito | Uso/consumo pessoal/final, conforme domínio da NT. |
| `indDest` | 1 dígito | Destinatário é o próprio tomador ou terceiro, conforme domínio. |

O Anexo VIII relaciona item da LC 116, NBS possíveis, `cIndOp` e `cClassTrib`. Não deixar o usuário escolher os quatro códigos soltos sem validação cruzada.

### 6.4 Simples Nacional na NFS-e — release 4 da NT 009

Campos:

| Campo/grupo | Conteúdo |
|---|---|
| `opSimpNac` | 1 não optante; 2 MEI; 3 ME/EPP optante; 4 optante pendente. |
| `regApIBSCBSSN` | 1 IBS e CBS pelo Simples; 2 CBS pelo Simples e IBS pelo regime regular; 3 IBS e CBS pelo regime regular. Obrigatório para `opSimpNac` 3 ou 4; não informar para 1 ou 2 nas regras conferidas. |
| `cAtvSN` | Código de atividade do Simples na NFS-e, valores de serviço da LC 123/2006 — conferidos 7 a 14 e 90. Exemplos: 7 Anexo III com ISS; 9 Fator R; 14 Anexo IV; 90 não tributada. Usar tabela completa do Anexo VI. |
| `vReceitaBrutaSN` | Receita bruta da operação para apuração do Simples, com separação interna/externa conforme indicador do cClassTrib. |
| `gTribSN` | Na NFS-e gerada: alíquota e valor do IBS/CBS do Simples — `pIBSSN`, `vIBSSN`, `pCBSSN`, `vCBSSN`. Em `regApIBSCBSSN=2`, só CBS no grupo; IBS segue regime regular. Em `=3`, não informar `gTribSN`. |

Atenção à grafia: na NFS-e é **`cAtvSN`**; na NF-e/NFC-e é **`cAtivSN`**. Não compartilhar o mesmo nome de campo no código sem mapeamento explícito.

### 6.5 Endpoints e convivência de leiautes

- Produção v2 Sefin Nacional: `https://sefin.nfse.gov.br/v2/docs/index`
- Produção v2 ADN: `https://adn.nfse.gov.br/v2/docs/index.html`
- Endpoints v2 aceitam somente leiaute **1.02** da NT 009.
- Endpoints atuais continuam temporariamente com leiaute **1.01**; data de desligamento será divulgada em NT futura.
- Produção Restrita é o ambiente de testes/homologação da NFS-e nacional. Confirmar endpoint e versão aceita antes de cada rodada: fonte de implementação relatou recusa da 1.01 na Produção Restrita no fim de 2026.

---

## 7. Roteiro de homologação SEFAZ com certificado A1

### 7.1 O que o Leandro precisa providenciar

Para NF-e/NFC-e no Paraná, usando empresa piloto real:

1. **Empresa piloto definida**: CNPJ, IE ativa no CAD/ICMS, regime tributário/CRT, CNAE, endereço e município. Sem IE ativa, não há homologação estadual útil.
2. **Certificado A1 e-CNPJ ICP-Brasil** da empresa piloto, arquivo `.pfx`/`.p12` e senha. Guardar no cofre; nunca em Git, chat, planilha ou variável pública. A1 é o formato prático para servidor; A3 também é aceito no padrão, mas exige mídia física/leitor e não serve bem para SaaS.
3. **Acesso ao Receita/PR** do responsável/contador para UPD e consultas.
4. **CSC da NFC-e**: código de segurança do contribuinte e ID do CSC, separados por ambiente quando a SEFA-PR exigir. Sem CSC, QR Code da NFC-e não fecha.
5. **Dados do sistema/responsável técnico**: razão social, CNPJ, contato e, se a UF exigir, CSRT. Confirmar se o Paraná exige CSRT para o modelo/segmento antes de prometer prazo.
6. **Contador validando enquadramentos**: CRT, CFOP, CSOSN/CST ICMS, NCM/CEST, CST IBS/CBS, cClassTrib, cAtivSN e alíquotas efetivas do Simples.
7. **Série e numeração próprias de homologação**, separadas da produção, com controle de inutilização/cancelamento.
8. **Decisão de escopo**: começar por NF-e ou NFC-e. CT-e só faz sentido com transportadora piloto; NFS-e só com prestador e município aderente/fluxo nacional confirmado.

Para NFS-e nacional:

1. Prestador piloto com inscrição municipal e enquadramento no Simples/regime regular definidos.
2. Certificado A1 e-CNPJ ou e-CPF conforme o prestador e a regra do emissor/API.
3. Acesso ao Emissor Nacional/Produção Restrita e confirmação de como São José dos Pinhais compartilha/emite: sistema municipal próprio, emissor nacional ou ADN.
4. Tabela de serviços do piloto: item LC 116, `cTribNac`, `cNBS`, `cIndOp`, CST, `cClassTrib`, `cAtvSN` se Simples.

Para CT-e:

1. Transportadora piloto com IE ativa e credenciamento CT-e.
2. Certificado A1 e-CNPJ.
3. RNTRC/ANTT quando aplicável à operação.
4. Modal, CFOP, tomador, origem/destino e documentos originários de teste.

### 7.2 Ambientes

| Documento | Homologação/teste | Produção | Identificação no XML |
|---|---|---|---|
| NF-e/NFC-e | Web services de homologação do autorizador da UF; no PR, acesso automático para IE ativa no CAD/ICMS segundo a SEFA-PR | Web services de produção após autorização do sistema emissor | `tpAmb=2` homologação; `tpAmb=1` produção |
| CT-e/CT-e OS | Ambiente de homologação do autorizador | Produção após credenciamento/habilitação | `tpAmb=2` / `tpAmb=1` |
| NFS-e nacional | Produção Restrita | Sefin Nacional/ADN produção, endpoints v2 para NT 009 | Versão do leiaute e endpoint; não confundir com `tpAmb` da NF-e |

Documento de homologação **não tem validade fiscal**. Na NF-e de homologação, usar a literal exigida no nome do destinatário: `NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL`. Conferir literais equivalentes de NFC-e/CT-e no manual vigente.

### 7.3 Passo a passo NF-e/NFC-e no Paraná

1. **Conferir a empresa piloto** no CAD/ICMS: IE ativa, CRT, CNAE e regime. Se for Simples, confirmar CRT 1, 2 ou MEI CRT 4.
2. **Instalar o A1 no cofre do ambiente de teste**, com senha fora do código. Testar leitura do certificado, validade, CNPJ do titular e cadeia ICP-Brasil.
3. **Cadastrar o sistema/responsável técnico** conforme NPF aplicável no Receita/PR/UPD. Para produção, pedir autorização de uso do sistema emissor; homologação não exige credenciamento prévio para IE ativa, segundo a SEFA-PR.
4. **Obter CSC/ID CSC da NFC-e** para homologação e, depois, produção.
5. **Baixar schemas e NTs vigentes** do Portal Nacional da NF-e e do autorizador. Registrar versão do pacote usado em cada teste.
6. **Configurar endpoints de homologação** do autorizador do PR e TLS mútuo com o A1. Nunca apontar teste para produção.
7. **Status do serviço**: consultar status antes de emitir; guardar `cStat`, motivo, tempo e versão do aplicativo.
8. **Primeira NF-e de homologação**: item simples, CST 000/cClassTrib 000001 somente se o contador confirmar; validar schema local, assinar XMLDSig, transmitir, guardar XML assinado, protocolo e retorno completo.
9. **Primeira NFC-e de homologação**: venda a consumidor, QR Code com CSC de homologação, DANFE NFC-e e consulta pela chave/QR.
10. **Eventos e contingências**: cancelamento, inutilização, consulta protocolo, carta de correção quando cabível, rejeição por schema, rejeição por CST/cClassTrib, duplicidade, timeout e reenvio idempotente.
11. **Matriz IBS/CBS**: rodar os casos da seção 8.
12. **Só depois** pedir/liberar produção, trocar endpoint, `tpAmb=1`, CSC de produção, série/numeração de produção e emitir a primeira nota real acompanhada pelo contador.

### 7.4 Passo a passo NFS-e nacional

1. Confirmar município e canal: emissor nacional, sistema municipal integrado ou compartilhamento via ADN.
2. Acessar Produção Restrita com certificado do prestador.
3. Montar DPS leiaute 1.02, assinar e enviar ao endpoint de teste correspondente.
4. Testar serviço geral com CST/cClassTrib/cIndOp/cNBS combinando; depois CST sem `gIBSCBS`; depois ajuste de base `vAjusteBC`.
5. A partir da release 4, testar Simples `regApIBSCBSSN` 1, 2 e 3 e `cAtvSN`.
6. Guardar DPS enviada, NFS-e retornada, DANFSe, erros E#### e versão do leiaute.
7. Migrar produção para endpoints v2 antes de 01/01/2027, sem desligar o fluxo 1.01 até a data oficial de descontinuação.

### 7.5 Passo a passo CT-e

1. Só abrir esta frente com transportadora piloto real.
2. Conferir IE, credenciamento CT-e, certificado A1 e modal.
3. Homologar CT-e normal, CT-e OS ou Simplificado conforme o piloto — não os três por obrigação.
4. Testar grupo IBS/CBS, `vTPrest`, `vTPrestLiq`, `vTotDFe`, cancelamento/eventos e documento originário.
5. Testar Simples CRT 1, CRT 2 e regime regular somente se houver piloto de cada enquadramento; caso contrário, deixar como caso de mesa com XML de exemplo, sem prometer autorização.

---

## 8. Matriz mínima de testes

| # | Caso | Documento | Resultado esperado |
|---:|---|---|---|
| 1 | Regime regular, venda integral CST 000/cClassTrib 000001 | NF-e | Autoriza em homologação; totais IBS/CBS batem com itens. |
| 2 | Mesmo caso | NFC-e | Autoriza; QR Code e DANFE NFC-e conferem. |
| 3 | CST/cClassTrib inexistente | NF-e | Rejeição tratada sem perder a venda; mensagem mostra item e código. |
| 4 | cClassTrib válido na NF-e, inválido na NFC-e | NFC-e | Sistema barra antes ou trata rejeição; não troca código sozinho. |
| 5 | CST sem `gIBSCBS` com valores informados | NF-e/NFS-e | Barra localmente; não envia grupo proibido. |
| 6 | Redução de alíquota CST 200 | NF-e | `gRed` e alíquota efetiva conferem com a tabela. |
| 7 | Diferimento/devolução/crédito presumido | NF-e/CT-e | Só nas hipóteses da tabela; totais refletem dedução correta. |
| 8 | Simples CRT 1 sem regime regular | NF-e/NFC-e | `cAtivSN` + `gTribSN`; sem `gIBSCBS`; total `gTribSN` bate. |
| 9 | Simples CRT 2 excesso de sublimite | NF-e/CT-e | IBS regular + CBS no `gTribSN`; sem duplicar CBS. |
| 10 | Simples com regime regular | NF-e/CT-e | `tpRegimeIBSCBS=1`; grupo regular; sem `gTribSN`. |
| 11 | MEI | NF-e/CT-e | Sem grupo `IBSCBS`. |
| 12 | Devolução/complementar referenciando nota anterior a 2027 | NF-e | Regra de exceção da NT aplicada; não exigir grupo indevidamente. |
| 13 | Transporte integral | CT-e | Grupo da prestação, `vTPrestLiq` e `vTotDFe` conferem. |
| 14 | Serviço geral | NFS-e DPS 1.02 | Sefin devolve NFS-e com localidade, base e valores; DANFSe confere. |
| 15 | Serviço imune/isento sem detalhamento | NFS-e DPS 1.02 | Sem `gIBSCBS`/`cIndOp` quando a tabela proibir. |
| 16 | Simples na NFS-e, release 4 | NFS-e | `regApIBSCBSSN` 1/2/3 e `cAtvSN` conforme enquadramento. |
| 17 | Certificado vencido/revogado/senha errada | Todos | Erro claro antes da transmissão; nenhum documento marcado como autorizado. |
| 18 | Timeout após envio | NF-e/NFC-e/CT-e | Consulta pela chave antes de reenviar; sem duplicar número/chave. |
| 19 | Cancelamento e inutilização | NF-e/NFC-e/CT-e | Evento autorizado e status refletido no ERP. |
| 20 | Troca homologação → produção | Todos | Endpoint, `tpAmb`, CSC, série e certificado conferidos em checklist assinado. |

Critério de pronto: XML enviado, XML autorizado, protocolo/retorno, DANFE/DANFSe/DACTE e log de rejeições guardados por caso. “A tela disse salvo” não é prova.

---

## 9. Decisões e incertezas

### Depende do Leandro

- Empresa piloto real para NF-e/NFC-e e, se for o caso, prestador para NFS-e e transportadora para CT-e.
- Certificado A1 e-CNPJ da empresa piloto e senha pelo cofre.
- Acesso Receita/PR/UPD e CSC da NFC-e.
- Contador para validar CST/cClassTrib, `cAtivSN`/`cAtvSN` e alíquotas efetivas do Simples.
- Decidir ordem: recomendação técnica é **NFC-e/NF-e primeiro** para comércio; NFS-e em paralelo só se houver prestador piloto; CT-e depois, com transportadora.

### Incerto por falta da auditoria da MuLeCa

- Quais arquivos do núcleo fiscal ela já alterou ou pretende alterar.
- Matriz CNAE/segmentos e casos antiga/nova/transição citados na foto.
- Se a equipe já escolheu biblioteca/emissor, autorizador, série, responsável técnico ou CSRT.
- Se existe empresa piloto e certificado já providenciados em outra sessão.
- Qual repo/branch a equipe considera fonte da verdade para documentação fiscal.

### Incerto por mudança normativa

- Data em que a rejeição por ausência de `IBSCBS` entra em produção na NF-e/NFC-e e no CT-e.
- Desligamento dos endpoints NFS-e 1.01.
- Release 4 da NT 009 em 24/12/2026: confirmar implantação real.
- Etapas de março/abril de 2027 da NT 2025.002 v1.60 e NTs de valor líquido/pagamento.
- Alíquota CBS de referência e hipóteses de redução aplicáveis ao piloto em 2027.

---

## 10. Fontes oficiais e de conferência

### Oficiais

- Portal Nacional da NF-e — avisos NT 2025.002 v1.60/v1.61, pacote de schemas e Informe Técnico 2025.002: http://www.nfe.fazenda.gov.br/portal/informe.aspx?ehCTG=false#142
- Portal Nacional da NF-e — Informes Técnicos: https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=hXzemuyNHW4=&lt
- Portal Nacional da NF-e — Manuais/MOC: https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=ndIjl+iEFdE=&AspxAutoDetectCookieSupport=1
- Portal do CT-e — avisos e Ato Conjunto RFB/CGIBS nº 4/2026: https://www.cte.fazenda.gov.br/portal/informe.aspx?ehCTG=false&page=2&pagesize=5
- Portal do CT-e — Notas Técnicas: https://www.cte.fazenda.gov.br/portal/consulta.aspx/listaConteudo.aspx?tipoConteudo=Y0nErnoZpsg%3D
- CT-e NT 2026.005 Simples Nacional: https://www.cte.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=AtaVevRXCIQ%3D
- Ato Conjunto RFB/CGIBS nº 7/2026: https://cgibs.gov.br/upload/arquivos/202611/13061456-ato-conjunto-7-rfb-cgibs-alteracao-ato-4.pdf
- Ato Técnico Conjunto nº 13/2026 — documentação técnica DF-e e NFS-e NT 009 v1.02: https://www.cgibs.gov.br/upload/arquivos/202612/01174325-ato-tecnico-conjunto-13-2026-dfes-nfse-dere.pdf
- Portal da NFS-e — NT 009 releases 1–3 em produção: https://www.gov.br/nfse/pt-br/noticias/releases-1-2-e-3-em-producao
- Portal da NFS-e — cronograma NT 009: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009
- Portal da NFS-e — publicação da NT 009: https://www.gov.br/nfse/pt-br/noticias/publicada-a-nota-tecnica-009-da-nfs-e
- SEFA-PR — perguntas frequentes NF-e, homologação e credenciamento: https://atendimento.fazenda.pr.gov.br/sacsefa/portal/assuntosReferente/23
- SEFA-PR — perguntas frequentes NFC-e, homologação e credenciamento: https://atendimento.fazenda.pr.gov.br/sacsefa/portal/assuntosReferente/22
- MOC on-line SEFA-PR NF-e/NFC-e: https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/VisaoGeral.html
- MOC on-line SEFA-PR CT-e: https://moc.sped.fazenda.pr.gov.br/CTe/index.html

### Conferência técnica secundária

Usadas apenas para localizar campos e cruzar versões; em conflito, vale a fonte oficial.

- NT 2025.002 v1.61 explicada: https://pegaxml.com.br/notas-tecnicas/nt-2025-002-ibs-cbs-e-is-na-nf-e
- NT 2026.005 NF-e Simples: https://migrate.info/blog/brasil/nt-2026-005-nfe-simples-nacional-ibs-cbs
- CT-e IBS/CBS e NT 2026.004: https://brudam.com.br/ibs-cbs-cte/
- CT-e Simples NT 2026.005: https://guidisdfe.com.br/guias/cte-e-cte-os-do-simples-em-2027
- NFS-e NT 009 explicada: https://pegaxml.com.br/notas-tecnicas/nfse-nt-009-leiaute-ibs-cbs
- NFS-e campos IBS/CBS: https://emitta.com.br/guias/campos-de-ibs-e-cbs-na-nfs-e/
- Ato Conjunto nº 7/2026 explicado: https://www.geradordanfe.com.br/artigos/ato-conjunto-rfb-cgibs-7-2026-simples-nacional

---

## 11. Registro da entrega

- Arquivo local: `~/workspace/proactivity/2026-12-17-reforma-tributaria/leiaute-xml-homologacao.md`
- Publicação GitHub: repo `leandrocanuto2012-netizen/assados` (LcA-ERP), caminho `docs/reforma-tributaria/2026-12-17-leiaute-xml-homologacao.md` — escolhido porque o commit mais recente do repo em 17/12/2026 é a Fase 0 da Reforma Tributária IBS/CBS no ERP, com transmissão A1/SEFAZ declarada como Fase 1.
- HUB local mínimo: `~/workspace/hub-equipe/HUB.md`
- Código do núcleo fiscal: **não alterado e não publicado nesta frente**.
- Próxima ação segura: Leandro/MuLeCa reconciliarem esta entrega com a auditoria IBS/CBS da outra sessão antes de qualquer implementação.
