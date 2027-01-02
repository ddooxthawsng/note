export function parseCsvRows(raw: string, delimiter = ',', maxRows = 200, maxCols = 30): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      if (row.length < maxCols) row.push(cell)
      cell = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1
      if (row.length < maxCols) row.push(cell)
      if (row.some((c) => c.length > 0)) rows.push(row)
      row = []
      cell = ''
      if (rows.length >= maxRows) return rows
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    if (row.length < maxCols) row.push(cell)
    if (row.some((c) => c.length > 0)) rows.push(row)
  }
  return rows
}
