# SonarQube Pull Tool

Kéo **Security Hotspots**, **Bugs**, **Vulnerabilities**, và **Code Smells** từ SonarQube cho 4 module (`qldtxdcb`, `qlksgtc`, `qlnvkhsk`, `qldmtc` — cả BE và FE) về local dạng Markdown + JSON kèm snippet code để sửa.

## Cài đặt nhanh

1. Tạo User Token tại `https://sonarqube.viettelsoftware.com/account/security`.
2. Copy `.env.sonar.example` thành `.env.sonar` và điền token:
   ```env
   SONAR_TOKEN=squ_xxxxxxxxxxxxxxxxxxxx
   ```
3. Double-click `pull-sonar.bat` để kéo toàn bộ 4 module (8 projects).

## CLI nâng cao

```powershell
# Kéo riêng 1 hoặc nhiều module / project
node sonar-pull.mjs --only qldtxdcb
node sonar-pull.mjs --only qldtxdcb-fe,qldmtc

# Ghi đè scope (new | overall) hoặc branch
node sonar-pull.mjs --only qldtxdcb --scope overall
node sonar-pull.mjs --branch sit

# Kiểm tra URL API sẽ gọi (không gửi request)
node sonar-pull.mjs --dry-run

# Mở nhanh trang tạo token
node sonar-pull.mjs --open-token
```

## Kết quả

- Tổng hợp: `reports/SUMMARY.md` và `reports/summary.json`
- Chi tiết từng project: `reports/<module>/<module>-<side>.md` và `.json`
