import { describe, expect, it } from "vitest";
import { parseItauInvoiceWithAudit, type ItauParseValue } from "../../src/institutions/itau/index.js";
import type { ExtractedPdf } from "../../src/pdf/index.js";
import { extractPdfText } from "../../src/pdf/index.js";
import { PDFDocument, StandardFonts } from "pdf-lib";

function example(): ExtractedPdf {
  const pages: ExtractedPdf["pages"] = [];
  const page=(n:number,rows:Array<[number,number,string]>)=>pages.push({page:n,text:"",items:rows.map(([x,y,text])=>({x,y,text}))});
  page(1,[
    [110,800,"PESSOA FICTICIA"],[110,785,"ENDERECO FICTICIO 123"],[110,770,"Abertura: 10/01/2027"],
    [400,800,"PLATINUM"],[360,780,"Resumo da fatura em R$"],[360,760,"Vencimento 15/02/2027"],
    [360,740,"Saldo financiado 0,00"],[360,720,"Total desta fatura 10,00"],
    [360,700,"Lançamentos atuais 10,00"],[360,680,"Repasse de IOF em R$ 0,00"],
    [100,710,"PESSOA FICTICIA"],[100,700,"Cartão 0000.XXXX.XXXX.0000"],
    [50,670,"O total da sua fatura é Com vencimento em:"],[50,650,"R$ 10,00 15/02/2027"],
    [40,620,"Confira suas opções de pagamento abaixo, válidas até a data de vencimento:"],
    [40,595,"Pagamento mínimo:"],[40,580,"R$ 1,00"],[360,595,"Parcelas fixas:"],[360,570,"Não disponível"],
    [40,560,"Valor total financiado R$9,00 100,00%"],[40,545,"Encargos R$ 1,00"],[40,530,"IOF R$ 0,10"],
    [40,515,"Total a pagar R$ 10,10"],[40,500,"Juros: 10,00% a.m. CET: 20,00% a.a."],
    [70,460,"Banco Itaú S.A."],[440,460,"recibo do pagador"],[70,445,"Número do Documento 00000000"],
    [400,445,"Valor do Documento R$ 10,00"],[40,410,"Local de Pagamento"],[40,395,"PAGÁVEL EM QUALQUER BANCO"],
    [400,395,"Data de Vencimento"],[500,380,"15/02/2027"],
    [400,365,"Data do Processamento Nosso Número"],[500,359,"00000000"],[400,356,"10/02/2027"],
    [40,370,"Data do Documento Número do Documento"],[40,355,"10/02/2027 00000000"],
    [240,360,"DM N"],
    [40,340,"Instruções de responsabilidade do beneficiário"],[40,325,"Este boleto está disponível para pagamento total ou parcial"],
    [40,300,"Nome do Pagador CPF/CNPJ Endereço"],[40,285,"PESSOA FICTICIA 000.000.000-00"],
    [400,270,"Autenticação Mecânica - Ficha de Compensação"],
  ]);
  page(2,[
    [140,810,"Caso você pague um valor entre o mínimo e o total de sua fatura, o saldo será financiado."],
    [140,795,"O pagamento obrigatório é composto pelo saldo do crédito rotativo (R$ 0,00)."],
    [140,780,"pagamento obrigatório e o pagamento mínimo, consulte seu contrato."],
    [140,765,"Previsão para o próximo fechamento: 08/03/2027"],
    [140,740,"Pagamentos efetuados"],[140,725,"DATA VALOR EM R$"],[140,710,"10/01 PAGAMENTO -20,00"],
    [370,740,"Lançamentos: compras e saques"],[370,725,"DATA"],[400,725,"ESTABELECIMENTO"],[520,725,"VALOR EM R$"],
    [134,695,"P"],[140,695,"Total dos pagamentos"],[310,695,"-20,00"],
    [140,670,"Lançamentos: compras e saques"],[140,657,"TITULAR FICTICIO 0000"],
    [140,645,"DATA"],[170,645,"ESTABELECIMENTO"],[290,645,"VALOR EM R$"],
    [140,630,"26/01"],[170,630,"LOJA SINTETICA"],[318,630,"10,00"],[170,619,"Restaurante CIDADE FICTICIA"],
    [140,590,"Lançamentos no cartão 10,00"],[520,575,"continua..."],
    [70,555,"12345678 87654321"],[70,542,"12345678 87654321 0001"],
    [580,850,"2"],
  ]);
  page(3,[
    [140,800,"Compras parceladas - próximas faturas"],[140,780,"Próxima fatura 0,00"],
    [140,765,"Demais faturas 0,00"],[140,750,"Total para próximas faturas 0,00"],
    [140,730,"Limites de crédito Valor em R$"],[140,710,"Limite total de crédito 100,00"],
    [140,695,"Limite disponível 90,00"],[140,680,"Limite total utilizado 10,00"],
    [140,660,"Esses são os seus limites na data de fechamento dessa fatura."],[140,645,"Caso queira consultar informações sobre o seu"],[140,630,"limite, consulte nossos canais."],[140,615,"."],
    [140,590,"Encargos cobrados nesta fatura"],[140,575,"Juros do rotativo 10,00 % 0,00"],
    [140,560,"Juros de mora 1,00 % ao mês 0,00"],[140,545,"Multa por atraso 2,00 % 0,00"],
    [140,530,"IOF de financiamento (0,38 % + 0,00820 % a.d.) 0,00"],
    [140,510,"Novo teto de juros do cartão de crédito"],[280,495,"Valor em R$"],
    [140,480,"Credito Rotativo / Atraso"],[140,465,"Valor original da dívida 0,00"],
    [140,450,"Juros e encargos cobrados até o momento 0,00"],[140,435,"Percentual de juros sobre valor original 0,00%"],
    [140,415,"Os juros e encargos que você irá pagar são os apresentados na"],[140,400,"contratação, limitados ao valor original da dívida."],
    [140,380,"Fique atento aos encargos para o próximo"],[140,365,"período (16/02/2027 a 15/03/2027)"],
    [140,345,"Juros máximos do contrato 10,00 a.m. 20,00 a.a."],
    [140,320,"Simulação de Compras parceladas com juros e"],[140,305,"saques (próximo período)"],
    [140,290,"Limite de crédito 100,00"],[140,275,"Juros da compra parcelada 1,00 a.m. 12,00 a.a."],
    [140,255,"Ao contratar esse produto você declara que o pagamento dos"],[140,240,"valores devidos não compromete sua renda."],
    [580,850,"3"],
  ]);
  return {pageCount:pages.length,pages};
}
function parsed(e:ExtractedPdf) {
  const r=parseItauInvoiceWithAudit(e);if(!r.outcome.ok)throw new Error(r.outcome.error.code);
  return {v:r.outcome.value,a:r.audit};
}
describe("pendências auxiliares com regras explícitas",()=>{
  it("classifica auxiliares sem inventar despesas, preserva origem e declara conclusão",()=>{
    const {v,a}=parsed(example());
    expect(v.pending).toEqual([]);
    expect(v.transactions.map(t=>[t.type,t.amountCents])).toEqual([["PAYMENT",-2000],["PURCHASE",1000]]);
    expect(v.summary.charges.revolvingInterest?.cents).toBe(0);
    expect(v.summary.charges.lateInterest?.cents).toBe(0);
    expect(v.summary.charges.lateFee?.cents).toBe(0);
    expect(v.summary.minimumPayment?.cents).toBe(100);
    expect(v.summary.limitUsed?.cents).toBe(1000);
    expect(v.transactionMeta[1]).toMatchObject({category:"Restaurante",city:"CIDADE FICTICIA"});
    expect(v.completeness).toBe("COMPLETE");expect(v.reconciliation.status).toBe("VERIFIED");
    expect(a.lines.every(l=>l.classification!==null&&l.logicalRecordId!==null)).toBe(true);
    expect(v.ignored.some(i=>i.ruleId==="PAYMENT_SLIP")).toBe(true);
    expect(v.ignored.some(i=>i.ruleId==="FINANCING_SIMULATION")).toBe(true);
  });
  it.each([[1,420,320],[2,150,788],[3,140,650],[3,140,370],[3,140,280]])("não absorve compra completa/incompleta em bloco auxiliar p%s",(p,x,y)=>{
    for(const text of ["27/01 COMPRA INESPERADA 3,00","27/01 COMPRA SEM VALOR","DEBITO INESPERADO 3,00","27/01/2027 COMPRA SEM VALOR","27/01/2027 COMPRA INESPERADA 3,00","27/01LOJA SEM VALOR","27/01LOJA COLADA 3,00","27/01/2027LOJA SEM VALOR","27/01/2027 12345678","27/01/2027"]){
      const e=example();e.pages[p-1]!.items.push({x,y,text});const {v}=parsed(e);
      expect(v.pending.some(l=>l.rawText===text)).toBe(true);expect(v.completeness).toBe("INCOMPLETE");
    }
  });
  it("não confunde taxa percentual com encargo positivo efetivamente impresso",()=>{
    const e=example();e.pages[2]!.items.find(i=>i.text.startsWith("Juros do rotativo"))!.text="Juros do rotativo 10,00 % 1,00";
    const {v}=parsed(e);
    expect(v.summary.charges.revolvingInterest?.cents).toBe(100);
    expect(v.pending.some(p=>p.section==="CHARGES")).toBe(true);
    expect(v.transactions.filter(t=>t.type==="FEE")).toHaveLength(0); // tratamento financeiro novo não aprovado
    expect(v.completeness).toBe("INCOMPLETE");
  });
  it("complemento opcional desconhecido é preservado integralmente e sinalizado",()=>{
    const e=example();e.pages[1]!.items.find(i=>i.text.startsWith("Restaurante"))!.text="CLASSIFICACAO FICTICIA SEM SEPARADOR";
    const {v}=parsed(e);expect(v.transactionMeta[1]?.categoryCityText).toBe("CLASSIFICACAO FICTICIA SEM SEPARADOR");
    expect(v.transactionMeta[1]?.category).toBeUndefined();expect(v.transactionMeta[1]?.city).toBeUndefined();
    expect(v.metadataReviewRequired).toBe(true);expect(v.completeness).toBe("COMPLETE");
    expect(v.transactions.filter(t=>t.type==="PURCHASE").map(t=>t.amountCents)).toEqual([1000]);
  });
  it("cobre os blocos auxiliares em PDF sintético pelo extrator real",async()=>{
    const pdf=await PDFDocument.create();const font=await pdf.embedFont(StandardFonts.Helvetica);
    for(const pg of example().pages){const page=pdf.addPage([650,900]);for(const item of pg.items)page.drawText(item.text,{x:item.x,y:item.y,size:5,font});}
    const extracted=await extractPdfText(await pdf.save());const {v,a}=parsed(extracted);
    expect(v.pending).toEqual([]);expect(v.completeness).toBe("COMPLETE");
    expect(v.transactions.map(t=>[t.type,t.amountCents])).toEqual([["PAYMENT",-2000],["PURCHASE",1000]]);
    expect(a.lines.every(l=>l.classification!==null)).toBe(true);
  });
});

export { example as auxiliaryExample };
