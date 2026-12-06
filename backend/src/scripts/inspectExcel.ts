import path from "node:path";
import * as XLSX from "xlsx";

const workbookPaths = [
  path.resolve(__dirname, "../../../data/Customer_Master.xlsx"),
  path.resolve(__dirname, "../../../data/Last_5_Transactions.xlsx"),
];

for (const workbookPath of workbookPaths) {
  const workbook = XLSX.readFile(workbookPath);
  console.log(`\n${path.basename(workbookPath)}`);
  console.log(`Sheets: ${workbook.SheetNames.join(", ")}`);

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
      throw new Error(`Missing worksheet "${sheetName}" in ${workbookPath}`);
    }

    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: null,
    });

    console.log(`\n${sheetName}`);
    console.log(`Headers: ${JSON.stringify(rows[0] ?? [])}`);
    console.log(`Row count: ${Math.max(rows.length - 1, 0)}`);
    console.log(`First 3 rows: ${JSON.stringify(rows.slice(1, 4), null, 2)}`);
  }
}
