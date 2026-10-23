import { PDFDocument, StandardFonts } from "pdf-lib";

/** Dados inventados; gera PDF em memória, sem ler/derivar documentos privados. */
export async function buildHistoryPdf(variant: "january" | "february" | "january-copy" | "unknown") {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Fatulio synthetic history ${variant}`);
  pdf.setSubject("synthetic-only; dados inteiramente fictícios");
  pdf.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  pdf.setModificationDate(new Date("2026-01-01T00:00:00Z"));
  const page = pdf.addPage([620, 842]); const font = await pdf.embedFont(StandardFonts.Helvetica);
  const draw = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 9, font });
  const february = variant === "february";
  const amount = february ? "50,00" : "30,00";
  draw("Resumo da fatura em R$", 340, 780);
  draw("Saldo financiado 0,00", 340, 760);
  draw(`Lançamentos atuais ${amount}`, 340, 740);
  draw(`Total desta fatura ${amount}`, 340, 720);
  if (variant !== "unknown") draw(`Vencimento 15/${february ? "02" : "01"}/2026`, 340, 700);
  draw("Lançamentos: compras e saques", 40, 780);
  draw("DATA ESTABELECIMENTO VALOR EM R$", 40, 760);
  draw(`03/${february ? "02" : "01"} COMPRA FICTICIA IGUAL ${february ? "25,00" : "10,00"}`, 40, 740);
  draw(`03/${february ? "02" : "01"} COMPRA FICTICIA IGUAL ${february ? "25,00" : "10,00"}`, 40, 720);
  if (!february) draw("04/01 OUTRA COMPRA FICTICIA 10,00", 40, 700);
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

// Referências manuais: janeiro/cópia/sem data = 3 compras, 3000 centavos;
// fevereiro = 2 compras, 5000 centavos. Janeiro + fevereiro = 8000, com cópia = 11000.
