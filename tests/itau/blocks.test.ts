import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractPdfText, type ExtractedPdf } from "../../src/pdf/index.js";
import { parseItauInvoiceWithAudit } from "../../src/institutions/itau/index.js";
import { buildItauGeometryReport, diagnoseItauLayout } from "../../src/institutions/itau/index.js";
import { buildParseReport, formatParseSummary } from "../../src/cli/parse-report.js";

// Dados totalmente fictícios; posições deslocadas, sem copiar a fatura privada.
function fixture(shift = 0): ExtractedPdf {
  const pages: ExtractedPdf["pages"] = [];
  const page = (n: number, entries: Array<[number, number, string]>) => pages.push({page:n,text:"",items:entries.map(([x,y,text])=>({x:x+shift,y,text})).reverse()});
  const header = (x:number,y:number): Array<[number,number,string]> => [[x,y,"DATA"],[x+28,y,"ESTABELECIMENTO"],[x+150,y,"VALOR EM R$"]];
  page(1, [[360,760,"Resumo da fatura em R$"],[360,740,"Saldo financiado 0,00"],[360,720,"Total desta fatura 84,20"],
    [220,700,"Vencimento: 15/04/2027"],[220,680,"Emissão: 08/04/2027"],[220,660,"Previsão próx. Fechamento: 08/05/2027"]]);
  page(2, [[150,780,"Lançamentos: compras e saques"],[380,780,"Lançamentos: compras e saques"],...header(150,760),...header(380,760),
    [150,740,"26/03LOJA FICTICIA01/12"],[332,740,"10,05"],[178,730,"VAREJO . CIDADE TESTE"],
    [150,710,"26/03LOJA FICTICIA01/12"],[332,710,"10,05"],[178,700,"VAREJO . CIDADE TESTE"],
    [380,740,"25/03 OUTRA LOJA 20,00"],[380,710,"Lançamentos internacionais"],
    [380,690,"DATA ESTABELECIMENTO"],[550,690,"US$"],[570,690,"R$"],
    [380,670,"24/03 SERVICO EXTERIOR"],[566,670,"40,00"],[475,660,"8,00 USD"],[536,660,"8,00"],[400,650,"Dólar de Conversão R$ 5,00"],
    [380,630,"Repasse de IOF em R$ 4,10"],[380,610,"Total transações inter. em R$ 40,00"],
    [380,590,"Compras parceladas - próximas faturas"],...header(380,570),[380,550,"26/03LOJA FICTICIA02/12"],[560,550,"10,00"],
    // LEFT continua comprando abaixo do título FUTURE da RIGHT.
    [150,530,"27/03 ULTIMA LOJA 0,00"]]);
  page(3, [...header(150,780),[150,760,"26/03LOJA FICTICIA03/12"],[332,760,"9,95"],
    [150,740,"Próxima fatura"],[332,740,"19,95"],[150,720,"Demais faturas"],[332,720,"80,00"],
    [150,700,"Total para próximas faturas"],[332,700,"99,95"],[150,680,"Limites de crédito"]]);
  return {pageCount:pages.length,pages};
}
const value = (e:ExtractedPdf) => {
  const r=parseItauInvoiceWithAudit(e);expect(r.outcome.ok).toBe(true);
  if(!r.outcome.ok) throw new Error(r.outcome.error.code);
  return {value:r.outcome.value,audit:r.audit};
};
describe("blocos deslocados e registros multilinha",()=>{
  const minimal = (): ExtractedPdf => ({pageCount:1,pages:[{page:1,text:"",items:[
    [40,800,"Resumo da fatura em R$"],[40,780,"Vencimento 15/04/2027"],
    [40,760,"Saldo financiado 0,00"],[40,740,"Total desta fatura 10,00"],[40,720,"Repasse de IOF em R$ 0,00"],
    [40,700,"Lançamentos: compras e saques"],[40,680,"26/03 LOJA TESTE 10,00"],
    [360,800,"Compras parceladas - próximas faturas"],[360,780,"Próxima fatura 0,00"],[360,760,"Demais faturas 0,00"],
    [360,740,"Total para próximas faturas 0,00"],
  ].map(([x,y,text])=>({x:x as number,y:y as number,text:text as string}))} ]});
  it("certifica somente o caso completo sem conflitos",()=>{
    const e=minimal();const v=value(e).value;
    expect(v.completeness).toBe("COMPLETE");expect(v.reconciliation.status).toBe("VERIFIED");
    e.pages[0]!.items.push({x:40,y:730,text:"Total desta fatura 20,00"});
    const conflict=value(e).value;
    expect(conflict.warnings.some(w=>w.startsWith("DUPLICATE_LABEL_CONFLICT:"))).toBe(true);
    expect(conflict.completeness).toBe("INCOMPLETE");expect(conflict.reconciliation.status).toBe("NOT_VERIFIABLE");
  });
  it("não absorve dois registros futuros em um só lançamento",()=>{
    const e=minimal();e.pages[0]!.items.push({x:360,y:790,text:"26/03 LOJA A 01/12 10,00 27/03 LOJA B 02/12 20,00"});
    const v=value(e).value;
    expect(v.futureInstallments.items).toHaveLength(0);
    expect(v.pending).toEqual(expect.arrayContaining([expect.objectContaining({section:"FUTURE",reason:"UNRECOGNIZED_LINE"})]));
    expect(v.completeness).toBe("INCOMPLETE");
  });
  it("não certifica subtotais contraditórios nem relatório adulterado",()=>{
    const e=minimal();e.pages[0]!.items.push({x:40,y:750,text:"Lançamentos atuais 20,00"});
    const v=value(e).value;expect(v.completeness).toBe("INCOMPLETE");
    expect(v.warnings.some(w=>w.startsWith("COMPONENT_TOTAL_DIFFERENCE:"))).toBe(true);
    const report=buildParseReport(e,{ok:true,value:v},{includeText:false});
    const altered=structuredClone(report);
    altered.financial!.componentChecks!.current.computedTotalCents=1;
    expect(()=>buildParseReport(e,{ok:true,value:altered.financial!},{includeText:false})).toThrow();
  });
  it.each([0,47,-30])("reconstrói sem split fixo (deslocamento %s)",(shift)=>{
    const {value:v,audit}=value(fixture(shift));
    expect(v.transactions.map(t=>t.amountCents)).toEqual([1005,1005,2000,4000]);
    expect(v.transactions[0]?.description).toBe("LOJA FICTICIA");
    expect(v.transactionMeta[0]).toMatchObject({category:"VAREJO",city:"CIDADE TESTE"});
    expect(v.transactionMeta[0]?.sourceRegion).toEqual({xMin:150+shift,xMax:332+shift,y:740});
    expect(v.futureInstallments.items[1]?.sourceRegion).toEqual({xMin:150+shift,xMax:332+shift,y:760});
    expect(v.international.details[0]).toMatchObject({currency:"USD",foreignAmount:"8.00",referenceUsdAmount:"8.00",exchangeRate:"5.00",amountBrlCents:4000});
    expect(v.futureInstallments.items.map(i=>i.amountCents)).toEqual([1000,995]);
    expect(v.futureInstallments.items.every(i=>i.dueMonth==="2027-05")).toBe(true);
    expect(v.futureInstallments.otherInvoices?.cents).toBe(8000);
    expect(v.pending.some(p=>p.reason==="ZERO_AMOUNT")).toBe(true);
    expect(audit.lines.every(l=>l.classification!==null)).toBe(true);
    expect(v.reconciliation.status).toBe("NOT_VERIFIABLE"); // compra incompleta: não declarar conciliado
  });
  it("passa pelo extrator PDF real, mantém duplicatas e centavos",async()=>{
    const pdf=await PDFDocument.create();const font=await pdf.embedFont(StandardFonts.Helvetica);
    for(const pg of fixture().pages){const page=pdf.addPage([650,850]);for(const item of pg.items)page.drawText(item.text,{x:item.x,y:item.y,size:5,font});}
    const extracted=await extractPdfText(await pdf.save());const {value:v}=value(extracted);
    expect(v.transactions.map(t=>t.amountCents)).toEqual([1005,1005,2000,4000]);
    expect(v.futureInstallments.items.map(t=>t.amountCents)).toEqual([1000,995]);
  });
  it("preserva moeda de origem BRL e referência USD diferentes do débito",()=>{
    const e=fixture();const items=e.pages[1]!.items;
    items.find(i=>i.text==="8,00 USD")!.text="37,00 BRL";
    const {value:v}=value(e);
    expect(v.international.details[0]).toMatchObject({currency:"BRL",foreignAmount:"37.00",referenceUsdAmount:"8.00",amountBrlCents:4000});
    expect(v.transactions.at(-1)?.amountCents).toBe(4000);
  });
  it("conversão incompleta permanece pendente sem fabricar compra",()=>{
    const e=fixture();e.pages[1]!.items=e.pages[1]!.items.filter(i=>!i.text.startsWith("Dólar de Conversão"));
    const {value:v}=value(e);expect(v.international.details).toHaveLength(0);
    expect(v.pending.some(p=>p.section==="INTERNATIONAL")).toBe(true);
  });
  it("mantém datas distintas, diagnóstico incompleto e rastreamento compartilhado",()=>{
    const e=fixture(47);const r=parseItauInvoiceWithAudit(e);if(!r.outcome.ok)throw new Error("fixture inválida");
    expect(r.outcome.value.summary).toMatchObject({dueDate:{iso:"2027-04-15"},issueDate:{iso:"2027-04-08"},predictedClosingDate:{iso:"2027-05-08"}});
    expect(r.outcome.value.transactionMeta[0]?.dateInference).toMatchObject({yearAmbiguous:true});
    const report=buildParseReport(e,r.outcome,{includeText:false});
    expect(report.stages.FINANCIAL_PARSING.status).toBe("INCOMPLETE");
    expect(formatParseSummary(report)).not.toMatch(/LOJA|84,20|SERVICO/);
    expect(diagnoseItauLayout(e).layoutWouldBeDetected).toBe(true);
    expect(buildItauGeometryReport(e).pages.flatMap(p=>p.rows)).toHaveLength(r.audit.lines.length);
  });
  it("mostra diferenças sem ajustar os valores ou certificar pendências",()=>{
    const {value:v}=value(fixture());
    expect(v.componentChecks?.current).toMatchObject({status:"VERIFIED",computedTotalCents:8420,differenceCents:0});
    expect(v.componentChecks?.future).toMatchObject({status:"VERIFIED",computedTotalCents:9995,differenceCents:0});
    const e=fixture();e.pages[0]!.items.find(i=>i.text.startsWith("Total desta"))!.text="Total desta fatura 84,21";
    e.pages[2]!.items.find(i=>i.text==="99,95")!.text="99,96";
    const changed=value(e).value;
    expect(changed.componentChecks?.current).toMatchObject({status:"DIFFERENCE",differenceCents:-1});
    expect(changed.componentChecks?.future).toMatchObject({status:"DIFFERENCE",differenceCents:-1});
    expect(changed.completeness).toBe("INCOMPLETE");
    expect(changed.transactions.map(t=>t.amountCents)).toEqual(v.transactions.map(t=>t.amountCents));
  });
});
