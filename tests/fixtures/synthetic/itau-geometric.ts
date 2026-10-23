import type { ExtractedPdf } from "../../../src/pdf/index.js";

type SyntheticLine = readonly [x: number, topY: number, text: string];

const page = (number: number, lines: readonly SyntheticLine[]) => ({
  page: number,
  text: lines.map(([, , text]) => text).join("\n"),
  items: lines.map(([x, topY, text]) => ({ x, y: 842 - topY, text })),
});

export const geometricItauExtraction: ExtractedPdf = {
  pageCount: 4,
  pages: [
    page(1, [
      [365, 97, "Resumo da fatura em R$"],
      [365, 130, "Pagamento efetuado em 10/02 -100,00"],
      [365, 160, "Vencimento 10/03/2025"],
      [365, 185, "Total desta fatura 250,00"],
    ]),
    page(2, [
      [133, 116, "Pagamentos efetuados"],
      [133, 132, "DATA VALOR EM R$"],
      [133, 148, "10/02 PAGAMENTO EFETUADO -100,00"],
      [133, 160, "Total dos pagamentos -100,00"],
      [133, 174, "Lançamentos: compras e saques"],
      [133, 190, "DATA ESTABELECIMENTO VALOR EM R$"],
      [133, 208, "03/02 COMPRA COLUNA ESQUERDA 20,00"],
      [133, 226, "07/02 COMPRA INCOMPLETA"],
      [351, 116, "Lançamentos: compras e saques"],
      [351, 132, "DATA ESTABELECIMENTO VALOR EM R$"],
      [351, 208, "04/02 COMPRA COLUNA DIREITA 30,00"],
    ]),
    page(3, [
      [143, 220, "05/02 CONTINUA ESQUERDA 40,00"],
      [143, 240, "REFERENCIA SEM CLASSIFICACAO"],
      [359, 220, "06/02 CONTINUA DIREITA 50,00"],
      [359, 514, "Lançamentos internacionais"],
      [359, 536, "08/02 SERVICO TESTE USD 10,00 COT 5,0000 50,00"],
      [359, 600, "Repasse de IOF em R$ 3,25"],
      [359, 620, "Total transações inter. em R$ 50,00"],
      [359, 640, "Total lançamentos inter. em R$ 53,25"],
      [359, 651, "Total dos lançamentos atuais 193,25"],
      [359, 676, "Compras parceladas - próximas faturas"],
      [359, 700, "04/2025 TV TESTE 04/10 25,00"],
    ]),
    page(4, [
      [143, 65, "05/2025 TV TESTE 05/10 25,00"],
      [143, 90, "Próxima fatura 25,00"],
      [143, 110, "Demais faturas 25,00"],
      [143, 130, "Total para próximas faturas 50,00"],
      [143, 178, "Limites de crédito"],
      [143, 200, "Limite total de crédito 500,00"],
      [143, 220, "Limite disponível 300,00"],
      [143, 240, "Limite utilizado 200,00"],
      [143, 280, "Encargos cobrados nesta fatura"],
      [143, 300, "Juros do rotativo 1,00"],
      [143, 320, "Juros de mora 0,20"],
      [143, 340, "Multa por atraso 0,50"],
      [143, 360, "Juros do rotativo"],
    ]),
  ],
};
