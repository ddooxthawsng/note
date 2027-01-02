use super::*;

pub fn builtin_definitions() -> Vec<DefinitionView> {
    let items = vec![
        DefinitionView {
            kind: "agent".into(),
            id: "analyst".into(),
            version: 1,
            name: "Analyst".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "sim",
                "maxAccess": "read",
                "promptSummary": "Phân tích yêu cầu, lập kế hoạch phạm vi hẹp và xác định tiêu chí kiểm thử.",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "java-dev".into(),
            version: 1,
            name: "Java Developer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "sim",
                "maxAccess": "workspace-write",
                "promptSummary": "Thực hiện sửa đổi tối giản trong phạm vi đã duyệt và giữ nguyên quy ước repo.",
                "skills": ["karpathy-guidelines", "java-springboot"],
                "allowedAreas": ["src"]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "code-review".into(),
            version: 1,
            name: "Code Reviewer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "sim",
                "maxAccess": "read",
                "promptSummary": "Kiểm tra độc lập diff, bảo mật và bằng chứng test trước khi xuất patch.",
                "skills": ["security-review"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "codex-planner".into(),
            version: 1,
            name: "Codex Planner".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "codex",
                "maxAccess": "read",
                "promptSummary": "Phân tích repo cục bộ bằng Codex CLI (chỉ đọc) và lập kế hoạch thay đổi.",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "codex-dev".into(),
            version: 1,
            name: "Codex Developer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "codex",
                "maxAccess": "workspace-write",
                "promptSummary": "Thực hiện thay đổi bằng Codex CLI trong bản clone cách ly sau khi được duyệt A1.",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": ["src"]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "claude-reviewer".into(),
            version: 1,
            name: "Claude Reviewer".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "claude",
                "maxAccess": "read",
                "promptSummary": "Đánh giá diff và rủi ro bảo mật độc lập bằng Claude CLI (chỉ đọc).",
                "skills": ["security-review"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "agent".into(),
            id: "gemini-analyst".into(),
            version: 1,
            name: "Gemini Analyst".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "cli": "gemini",
                "maxAccess": "read",
                "promptSummary": "Phân tích kiến trúc và tiêu chí nghiệm thu bằng Gemini CLI (chỉ đọc).",
                "skills": ["karpathy-guidelines"],
                "allowedAreas": []
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "team".into(),
            id: "analysis-only".into(),
            version: 1,
            name: "Chỉ phân tích".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "lead": "planner",
                "members": [
                    { "role": "planner", "agentId": "analyst", "agentVersion": 1, "maxAccess": "read" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "team".into(),
            id: "java-review".into(),
            version: 1,
            name: "Java Review".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "lead": "planner",
                "members": [
                    { "role": "planner", "agentId": "analyst", "agentVersion": 1, "maxAccess": "read" },
                    { "role": "developer", "agentId": "java-dev", "agentVersion": 1, "maxAccess": "workspace-write" },
                    { "role": "reviewer", "agentId": "code-review", "agentVersion": 1, "maxAccess": "read" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "analyze-only".into(),
            version: 1,
            name: "Phân tích & Lập kế hoạch".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Đọc repo, khoanh vùng file liên quan, đề xuất phương án tối giản và tiêu chí kiểm thử. Không sửa code.",
                "maxReworks": 0,
                "maxActiveMinutes": 30,
                "steps": [
                    {
                        "id": "plan",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Đọc mã nguồn liên quan, xác định phạm vi file tối thiểu, liệt kê rủi ro và tiêu chí kiểm thử. Tuyệt đối không sửa file."
                    }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "code-review-audit".into(),
            version: 1,
            name: "Rà soát Code & Diff (chỉ đọc)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Kiểm tra độc lập lỗi logic, edge-case, hiệu năng và quy ước trên repo hoặc thay đổi hiện tại. Chỉ đọc.",
                "maxReworks": 0,
                "maxActiveMinutes": 20,
                "steps": [
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "planner",
                        "out": "verdict",
                        "instruction": "Rà soát lỗi logic, edge-case, regression và tính dễ bảo trì trên mã nguồn/diff hiện tại. Xuất JSON {verdict, summary}."
                    }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "security-audit".into(),
            version: 1,
            name: "Kiểm toán Bảo mật (OWASP)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Quét bề mặt tấn công, phân quyền, xác thực, injection, rò rỉ secret và trust boundary. Chỉ đọc.",
                "maxReworks": 0,
                "maxActiveMinutes": 30,
                "steps": [
                    {
                        "id": "surface",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Lập bản đồ đầu vào (API/auth/DB/file/CLI) và xác định các điểm nhạy cảm cần kiểm toán bảo mật."
                    },
                    {
                        "id": "audit",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "instruction": "Kiểm tra độc lập OWASP: auth/RBAC, injection, path traversal, rò rỉ secret, race condition. Xuất JSON {verdict, summary}."
                    }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "feature".into(),
            version: 1,
            name: "Tính năng chuẩn (Spec-Driven)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Phân tích spec tối giản → duyệt A1 → triển khai gọn → chạy test → review độc lập → chốt A2.",
                "maxReworks": 2,
                "maxActiveMinutes": 60,
                "steps": [
                    {
                        "id": "plan",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Lập kế hoạch spec tối giản: file cần sửa, thay đổi hợp đồng (nếu có), và kế hoạch kiểm thử rõ ràng."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "edit",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Triển khai đúng theo kế hoạch đã duyệt, giữ diff nhỏ gọn, tái sử dụng helper sẵn có và không đụng ngoài phạm vi."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "edit" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "edit",
                        "instruction": "Đối chiếu diff với mục tiêu, bằng chứng test, quy ước và bảo mật. Chỉ pass khi không còn lỗi nghiêm trọng."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "bugfix".into(),
            version: 1,
            name: "Sửa lỗi gốc (Root-Cause Bugfix)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Truy nguyên nhân gốc trước → duyệt A1 → vá tối thiểu + regression test → review độc lập → chốt A2.",
                "maxReworks": 2,
                "maxActiveMinutes": 30,
                "steps": [
                    {
                        "id": "diagnose",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Truy nguyên nhân gốc (root cause), cách tái hiện lỗi và đề xuất bản vá tối thiểu kèm regression test."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "fix",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Vá đúng nguyên nhân gốc với thay đổi nhỏ nhất và bổ sung regression test ngăn lỗi tái diễn."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "fix" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "fix",
                        "instruction": "Xác nhận bản vá xử lý đúng nguyên nhân gốc, có regression test và không tạo tác dụng phụ."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "tdd-feature".into(),
            version: 1,
            name: "Phát triển hướng Test (TDD)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Lập kịch bản Red-Green-Refactor → duyệt A1 → viết test trước rồi cài đặt vừa đủ để pass → review → chốt A2.",
                "maxReworks": 2,
                "maxActiveMinutes": 60,
                "steps": [
                    {
                        "id": "test-spec",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Liệt kê các kịch bản test (happy path, edge-case, lỗi) theo chu trình Red-Green-Refactor trước khi code."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "tdd-impl",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Viết/cập nhật test thất bại trước (Red), sau đó viết mã tối thiểu để pass (Green) và dọn gọn (Refactor)."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "tdd-impl" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "tdd-impl",
                        "instruction": "Kiểm tra test phủ đủ edge-case, assert thực chất (không mock rỗng) và mã cài đặt tối giản."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
        DefinitionView {
            kind: "workflow".into(),
            id: "refactor-safe".into(),
            version: 1,
            name: "Tái cấu trúc an toàn (Refactor)".into(),
            state: "published".into(),
            built_in: true,
            spec: json!({
                "description": "Lập bản đồ phụ thuộc trước khi tách/dọn code → duyệt A1 → tái cấu trúc giữ nguyên hành vi → test & review → chốt A2.",
                "maxReworks": 1,
                "maxActiveMinutes": 45,
                "steps": [
                    {
                        "id": "impact-map",
                        "kind": "agent",
                        "role": "planner",
                        "out": "plan",
                        "instruction": "Lập bản đồ phụ thuộc và các caller bị ảnh hưởng. Xác định các bước refactor từng phần giữ nguyên hành vi."
                    },
                    { "id": "allow-edit", "kind": "approval", "action": "edit_workspace" },
                    {
                        "id": "refactor",
                        "kind": "agent",
                        "role": "developer",
                        "out": "candidate",
                        "instruction": "Tái cấu trúc sạch, xóa trùng lặp/dead code, tuyệt đối không đổi hành vi hay hợp đồng API công khai."
                    },
                    { "id": "test", "kind": "test", "presetId": "unit", "onFail": "refactor" },
                    {
                        "id": "review",
                        "kind": "agent",
                        "role": "reviewer",
                        "out": "verdict",
                        "onReject": "refactor",
                        "instruction": "Đảm bảo diff thuần refactor, không thay đổi hành vi ngoài ý muốn và test xanh."
                    },
                    { "id": "accept", "kind": "approval", "action": "export_patch" },
                    { "id": "export", "kind": "exportPatch" }
                ]
            }),
            updated_at: 0,
        },
    ];
    items
}
