import { cellsText, fold, type ColumnRows, type Row } from "./lines.js";
import type { IgnoredLine } from "./schema.js";
import type { Section } from "./sections.js";

export interface AuxiliaryRule {
  ruleId: IgnoredLine["ruleId"];
  reason: IgnoredLine["reason"];
  section?: Section;
}

/** Uma linha candidata a lançamento nunca é absorvida por um bloco informativo. */
const datedCandidate = (text:string) => {
  const match=/^(\d{2}\/\d{2}(?:\/\d{4})?)/.exec(text);
  return match!==null;
};
const moneyAtEnd = (text:string) => /-?\d+,\d{2}$/.test(text);
const dateLabels = /^(vencimento|emissao|previsao prox\. fechamento):? /;
const informationalMoney = /^(valor (?:total financiado|em |do documento|original da divida)|(?:\(=\) )?valor (?:do documento|cobrado)|encargos r\$|iof r\$|total a pagar|juros:|juros e encargos (?:cobrados|contratados|\S+ ate o momento)|limite de credito|juros (?:maximos|da compra parcelada)|taxa|percentual|% juros sobre|pagamento obrigatorio)/;

/** Regras de blocos por âncoras textuais e vizinhança; nenhuma coordenada privada é constante. */
export function resolveAuxiliaryPage(columns:ColumnRows, pageNumber:number, pageCount:number):Map<Row,AuxiliaryRule> {
  const out = new Map<Row,AuxiliaryRule>();
  const all = [...columns.LEFT,...columns.RIGHT];
  const mark = (row:Row,ruleId:AuxiliaryRule["ruleId"],reason:AuxiliaryRule["reason"],section?:Section) => {
    const text=cellsText(row.cells);
    if(datedCandidate(text)) return;
    out.set(row,{ruleId,reason,...(section===undefined?{}:{section})});
  };
  const allowed = (row:Row, previous:Row|undefined) => {
    const text=cellsText(row.cells), f=fold(text);
    if(datedCandidate(text)) return false;
    if(!moneyAtEnd(text)) return true;
    if(informationalMoney.test(f)) return true;
    // Valor isolado só quando adjacente a um rótulo explícito na mesma coluna.
    return /^r\$ ?\d+(?:\.\d{3})*,\d{2}$/.test(f) && previous!==undefined &&
      previous.y-row.y>0 && previous.y-row.y<=24 &&
      /(?:^(?:pagamento minimo|limite total de credito|data de vencimento)|valor do documento):?$/.test(fold(cellsText(previous.cells)));
  };
  const summary = all.find(r=>fold(cellsText(r.cells))==="resumo da fatura em r$");
  const card = columns.LEFT.find(r=>/^cartao \d{4}\.[xX]{4}\.[xX]{4}\.\d{4}$/i.test(fold(cellsText(r.cells))));
  const banner = columns.LEFT.find(r=>/^o total da sua fatura/.test(fold(cellsText(r.cells)))&&/com vencimento em:$/.test(fold(cellsText(r.cells))));
  const options = columns.LEFT.find(r=>/op(?:cao|coes) de pagamento.*data de vencimento:$/.test(fold(cellsText(r.cells))));
  const slip = all.find(r=>fold(cellsText(r.cells))==="recibo do pagador");
  const slipLabels = all.filter(r=>/^(local de pagamento|data do documento|nome do pagador)/.test(fold(cellsText(r.cells))));
  const slipTop = slip && slipLabels.length>=2 ? slip.y : null;

  for(const column of ["LEFT","RIGHT"] as const) {
    const rows=columns[column];
    for(let i=0;i<rows.length;i++) {
      const row=rows[i]!, text=cellsText(row.cells), f=fold(text);
      if (summary && card && banner && column==="LEFT" && row.y>=card.y && !dateLabels.test(f) && allowed(row,rows[i-1]))
        mark(row,"DOCUMENT_IDENTIFICATION","DOCUMENT_METADATA","INFORMATION");
      if (summary && /^(platinum|mastercard|visa|gold|black)$/.test(f) && row.y>summary.y)
        mark(row,"DOCUMENT_IDENTIFICATION","DOCUMENT_METADATA");
      if (banner && column==="LEFT" && (row===banner || (rows[i-1]===banner && row.y<banner.y && banner.y-row.y<=24 && /^r\$ .*\d{2}\/\d{2}\/\d{4}$/.test(f))))
        mark(row,"SUMMARY_INFORMATION","SUMMARY_NOT_TRANSACTION","INFORMATION");
      if (options && row.y<=options.y && (slipTop===null || row.y>slipTop) &&
          !/^limite total de credito:?/.test(f) && allowed(row,rows[i-1]))
        mark(row,"PAYMENT_OPTIONS","FINANCING_NOT_TRANSACTION","INFORMATION");
      if (slipTop!==null && row.y<=slipTop && allowed(row,rows[i-1]))
        mark(row,"PAYMENT_SLIP","PAYMENT_INSTRUCTIONS","INFORMATION");
      const previous=rows[i-1];
      const documentHeader=rows.slice(Math.max(0,i-2),i).find(r=>/^data do documento numero do documento/.test(fold(cellsText(r.cells))));
      const documentFields=/^(\d{2}\/\d{2}\/\d{4}) ([\dA-Z/.-]{8,40})$/.exec(text);
      if(slipTop!==null && row.y<slipTop && documentHeader && documentFields && row.cells.length<=2 &&
          documentHeader.y-row.y>0 && documentHeader.y-row.y<=16 &&
          Math.abs(row.cells[0]!.x-documentHeader.cells[0]!.x)<=3 && (documentFields[2]!.match(/\d/g)?.length??0)>=8) {
        out.set(row,{ruleId:"PAYMENT_SLIP",reason:"PAYMENT_INSTRUCTIONS",section:"INFORMATION"});
      }
      if(slipTop!==null && row.y<slipTop && previous && /^\d{2}\/\d{2}\/\d{4}$/.test(text) &&
          fold(cellsText(previous.cells))==="data de vencimento" && previous.y-row.y>0 && previous.y-row.y<=24 && row.cells[0]!.x>=previous.cells[0]!.x)
        out.set(row,{ruleId:"PAYMENT_SLIP",reason:"PAYMENT_INSTRUCTIONS",section:"INFORMATION"});
      const processingHeader=rows.slice(Math.max(0,i-2),i).find(r=>/^data do processamento(?: nosso numero)?$/.test(fold(cellsText(r.cells))));
      if(slipTop!==null && row.y<slipTop && processingHeader && /^\d{2}\/\d{2}\/\d{4}$/.test(text) &&
          processingHeader.y-row.y>0 && processingHeader.y-row.y<=16 && Math.abs(row.cells[0]!.x-processingHeader.cells[0]!.x)<=3)
        out.set(row,{ruleId:"PAYMENT_SLIP",reason:"PAYMENT_INSTRUCTIONS",section:"INFORMATION"});
      // Identificação do titular entre título da seção e cabeçalho da tabela.
      if (i>0 && i+1<rows.length && /^(lancamentos: compras e saques|lancamentos internacionais)$/.test(fold(cellsText(rows[i-1]!.cells))) &&
          /^(?:data estabelecimento valor em r\$|data estabelecimento us\$ r\$)$/.test(fold(cellsText(rows[i+1]!.cells))) &&
          /^[\p{L}][\p{L}\s]+(?:\s\d{4})?$/u.test(text) && !/\d{2}\/\d{2}|\d,\d{2}/.test(text))
        mark(row,"CARD_CONTEXT","DOCUMENT_METADATA");
      if(f==="continua...") mark(row,"CONTINUATION_MARKER","PRINT_METADATA");
      const dateAnchor=rows.find(r=>fold(cellsText(r.cells))==="data estabelecimento valor em r$")?.cells[0]?.x;
      if(dateAnchor!==undefined && row.cells[0]!.x<dateAnchor && /^\d{3,}(?: \d{3,}){1,3}$/.test(text))
        mark(row,"PRINT_CONTROL","PRINT_METADATA");
    }

    // Orientação anterior aos pagamentos: cada linha tem prefixo documental conhecido.
    const guidance=rows.findIndex(r=>/^caso voce pague /.test(fold(cellsText(r.cells))));
    const payments=rows.findIndex(r=>fold(cellsText(r.cells))==="pagamentos efetuados");
    if(guidance>=0 && payments>guidance) {
      for(let i=guidance;i<payments;i++) {
        const row=rows[i]!,f=fold(cellsText(row.cells));
        if((/^(caso voce pague|pagamento do valor total|o pagamento obrigatorio|a (?:prestacao|parcela|parcelamentos?) do saldo|pagamento obrigatorio e o pagamento minimo|previsao para o proximo fechamento:)/.test(f) ||
            (/^a parcela /.test(f)&&f.includes("saldo")&&f.includes("valor minimo"))) && !datedCandidate(f))
          mark(row,"PAYMENT_GUIDANCE","PAYMENT_INSTRUCTIONS","INFORMATION");
      }
    }
    const limits=rows.findIndex(r=>fold(cellsText(r.cells))==="limites de credito valor em r$");
    const charges=rows.findIndex(r=>fold(cellsText(r.cells))==="encargos cobrados nesta fatura");
    if(limits>=0 && charges>limits) {
      for(let i=limits+1;i<charges;i++) {
        const row=rows[i]!,f=fold(cellsText(row.cells));
        if (/^(esses sao os|caso queira|limite,)/.test(f)||f===".") mark(row,"CREDIT_LIMIT_DISCLOSURE","CREDIT_INFORMATION","LIMITS");
      }
    }
    let context: "CAP"|"RATES"|"SIMULATION"|null=null;
    for(let i=0;i<rows.length;i++) {
      const row=rows[i]!,f=fold(cellsText(row.cells));
      if(f==="novo teto de juros do cartao de credito") context="CAP";
      if(/^fique atento aos encargos para o proximo/.test(f)) context="RATES";
      if(/^simulacao de compras /.test(f)) context="SIMULATION";
      if(context && allowed(row,rows[i-1])) {
        const prefixes=context==="CAP" ? /^(novo teto de juros|valor em r\$|credito rotativo|valor original da divida|juros e encargos (?:cobrados|contratados|\S+ ate o momento)|percentual|% juros sobre|os juros e encargos|contratacao|proxima|eventualmente|fatura|outras operacoes|de parcelamento|para operacoes|(?:para|esse|este) calculo do teto|operacao de parcelamento)/ :
          context==="RATES" ? /^(fique atento aos encargos|periodo \(|juros maximos)/ :
          /^(simulacao de compras|(?:saques|crediario) \(proximo periodo\)|limite de credito|juros da compra parcelada|ao contratar|valores devidos)/;
        if(prefixes.test(f)) mark(row,context==="CAP"?"INTEREST_CAP_DISCLOSURE":context==="RATES"?"FUTURE_RATE_DISCLOSURE":"FINANCING_SIMULATION",
          context==="CAP"?"INTEREST_CAP_INFORMATION":"FINANCING_NOT_TRANSACTION",context==="CAP"?"INFORMATION":"SIMULATION");
      }
    }
    // Continuação curta de parágrafo do teto, cercada pelas âncoras conhecidas;
    // não absorve linhas com data/valor ou texto solto fora desse parágrafo.
    for(let i=1;i+1<rows.length;i++) {
      const row=rows[i]!, previous=rows[i-1]!, next=rows[i+1]!;
      if(out.get(previous)?.ruleId==="INTEREST_CAP_DISCLOSURE" && /em fatura\.\s/.test(fold(cellsText(row.cells))) &&
          /parcelamento/.test(fold(cellsText(next.cells))) && previous.y-row.y>0 && previous.y-row.y<=12 && row.y-next.y>0 && row.y-next.y<=12 &&
          !/\d,\d{2}/.test(cellsText(row.cells))) mark(row,"INTEREST_CAP_DISCLOSURE","INTEREST_CAP_INFORMATION","INFORMATION");
    }
  }
  // Marcador de página fora dos blocos de conteúdo, acima dos cabeçalhos.
  const headings=all.filter(r=>/^(resumo da fatura|lancamentos:|compras parceladas|pagamentos efetuados|data estabelecimento|limites de credito)/.test(fold(cellsText(r.cells))));
  if(headings.length) {
    const top=Math.max(...headings.map(r=>r.y));
    const right=all.filter(r=>r.y<top).flatMap(r=>r.cells.map(c=>c.x));
    const edge=right.length?Math.max(...right):Number.POSITIVE_INFINITY;
    for(const row of all) if(/^\d{1,2}$/.test(cellsText(row.cells)) && Number(cellsText(row.cells))<=pageCount && row.y>top+30 && row.cells[0]!.x>edge+15)
      mark(row,"PAGE_MARKER","PRINT_METADATA");
  }
  return out;
}

/** Lista de categorias documentais, comparada sem acentos; preservar grafia impressa. */
export function splitCategoryCity(text:string):{category:string;city:string}|null {
  const match=/^(\S+)\s+(.+)$/.exec(text);
  if(!match) return null;
  const known=new Set(["vestuario","transporte","saude","servicos","diversos","alimentacao","educacao","restaurante","restaurantes","supermercado","supermercados","turismo","outros","casa","lazer","posto","postos","viagem"]);
  return known.has(fold(match[1]!))?{category:match[1]!,city:match[2]!}:null;
}
