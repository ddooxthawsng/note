export function tokenizeStrictCurl(command: string):
  | { ok: true; tokens: string[] }
  | { ok: false; ruleCode: string; errorVi: string } {
  const input = String(command || '').replace(/\r\n/g, '\n')
  if (input.includes('\0')) {
    return {
      ok: false,
      ruleCode: 'NULL_BYTE',
      errorVi: 'Lệnh chứa ký tự null (\\0) không hợp lệ.',
    }
  }

  const tokens: string[] = []
  let i = 0
  const len = input.length

  while (i < len) {
    while (i < len) {
      const ch = input[i]
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        i += 1
        continue
      }
      if ((ch === '\\' || ch === '^') && input[i + 1] === '\n') {
        i += 2
        continue
      }
      break
    }
    if (i >= len) break

    let current = ''
    let hasToken = false

    while (i < len) {
      const ch = input[i]
      if (ch === ' ' || ch === '\t' || ch === '\n') break
      if ((ch === '\\' || ch === '^') && input[i + 1] === '\n') {
        i += 2
        continue
      }

      if (ch === "'") {
        hasToken = true
        i += 1
        while (i < len && input[i] !== "'") {
          current += input[i]
          i += 1
        }
        if (i >= len) {
          return {
            ok: false,
            ruleCode: 'UNCLOSED_QUOTE',
            errorVi: "Thiếu dấu nháy đơn (') đóng lại trong lệnh cURL.",
          }
        }
        i += 1
        continue
      }

      if (ch === '"') {
        hasToken = true
        i += 1
        while (i < len && input[i] !== '"') {
          if (input[i] === '\\' && i + 1 < len) {
            const next = input[i + 1]
            if (next === '"' || next === '\\') {
              current += next
              i += 2
              continue
            }
            if (next === '\n') {
              i += 2
              continue
            }
          }
          if (input[i] === '`' || (input[i] === '$' && input[i + 1] === '(')) {
            return {
              ok: false,
              ruleCode: 'SHELL_SUBSHELL',
              errorVi: 'Chặn toán tử subshell ($(...) hoặc `) bên trong dấu nháy kép vì lý do an toàn Pod.',
            }
          }
          current += input[i]
          i += 1
        }
        if (i >= len) {
          return {
            ok: false,
            ruleCode: 'UNCLOSED_QUOTE',
            errorVi: 'Thiếu dấu nháy kép (") đóng lại trong lệnh cURL.',
          }
        }
        i += 1
        continue
      }

      if (
        ch === ';' ||
        ch === '|' ||
        ch === '>' ||
        ch === '<' ||
        ch === '`' ||
        (ch === '&' && input[i + 1] === '&') ||
        (ch === '$' && input[i + 1] === '(')
      ) {
        return {
          ok: false,
          ruleCode: 'SHELL_OPERATOR',
          errorVi: `Chặn toán tử shell ("${ch}") khi chạy trong Pod. Chế độ Pod chỉ cho phép 1 lệnh cURL HTTP duy nhất (không dùng sh -c).`,
        }
      }

      if (ch === '\\' && i + 1 < len) {
        hasToken = true
        current += input[i + 1]
        i += 2
        continue
      }

      hasToken = true
      current += ch
      i += 1
    }

    if (hasToken) tokens.push(current)
  }

  return { ok: true, tokens }
}
