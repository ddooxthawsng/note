import {
  FlaskConical, Sparkles,
  Upload
} from 'lucide-react'
import toast from 'react-hot-toast'
import { cn } from '@/shared/utils/cn'
import { useLogAiDiagnosis } from './hooks/useLogAiDiagnosis'
import type { LogEntry } from '@/tools/logs/types'

const DEMO_JAVA_ORACLE_LOG = `2026-12-26T03:12:00.100Z 2026-12-26 10:12:00.100  INFO 1 --- [http-nio-8080-exec-1] c.v.health : GET /actuator/health 200 OK kube-probe/1.28
2026-12-26T03:12:01.020Z 2026-12-26 10:12:01.020  INFO 1 --- [http-nio-8080-exec-5] c.v.o.OrderController : POST /api/v1/orders Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.abc123def456
2026-12-26T03:12:01.410Z 2026-12-26 10:12:01.410 DEBUG 1 --- [http-nio-8080-exec-5] o.h.SQL : update inventory set qty = qty - 1 where sku_id = 40219
2026-12-26T03:12:04.512Z 2026-12-26 10:12:04.512  WARN 1 --- [http-nio-8080-exec-5] c.z.h.pool.ProxyConnection : HikariPool-1 - Connection jdbc:oracle:thin:app_order/MyDbPass2026@oracle-sit:1521/ORCL slow query 3092ms
2026-12-26T03:12:04.600Z 2026-12-26 10:12:04.600 ERROR 1 --- [http-nio-8080-exec-5] c.v.o.OrderService : Failed to commit order id=991823 req=550e8400-e29b-41d4-a716-446655440001
org.springframework.web.util.NestedServletException: Request processing failed
\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:897)
\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:162)
\tat com.viettel.order.OrderController.create(OrderController.java:74)
\tat com.viettel.order.OrderService.saveOrder(OrderService.java:142)
Caused by: java.sql.SQLException: ORA-00060: deadlock detected while waiting for resource
\tat oracle.jdbc.driver.T4CTTIoer11.processError(T4CTTIoer11.java:509)
\tat com.viettel.order.OrderRepo.updateInventory(OrderRepo.java:88)
2026-12-26T03:12:06.100Z 2026-12-26 10:12:06.100 ERROR 1 --- [http-nio-8080-exec-8] c.v.o.OrderService : Failed to commit order id=991829 req=550e8400-e29b-41d4-a716-446655440009
org.springframework.web.util.NestedServletException: Request processing failed
\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:897)
\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:162)
\tat com.viettel.order.OrderController.create(OrderController.java:74)
\tat com.viettel.order.OrderService.saveOrder(OrderService.java:142)
Caused by: java.sql.SQLException: ORA-00060: deadlock detected while waiting for resource
\tat oracle.jdbc.driver.T4CTTIoer11.processError(T4CTTIoer11.java:509)
\tat com.viettel.order.OrderRepo.updateInventory(OrderRepo.java:88)
2026-12-26T03:12:08.200Z 2026-12-26 10:12:08.200  INFO 1 --- [http-nio-8080-exec-1] c.v.health : GET /actuator/prometheus 200 OK`

interface Props {
  sourceMode: "paste" | "k8s"
  fileInputRef: React.MutableRefObject<HTMLInputElement | null>
  handleFilePicked: (file: File | undefined) => void
  handleApplyRawText: (next: string, label: string) => void
  entries: LogEntry[]
  setPasteDraftOpen: React.Dispatch<React.SetStateAction<boolean>>
  pasteDraftOpen: boolean
  setAiPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setMobilePane: React.Dispatch<React.SetStateAction<"ai" | "logs">>
  aiPanelOpen: boolean
  ai: ReturnType<typeof useLogAiDiagnosis>
  focusLabel: string | null
}

export function LogSourceActions({
  sourceMode, fileInputRef, handleFilePicked, handleApplyRawText, entries,
  setPasteDraftOpen, pasteDraftOpen, setAiPanelOpen, setMobilePane, aiPanelOpen, ai,
  focusLabel,
}: Props) {

  return (
    <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
      {sourceMode === 'paste' && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".log,.txt,.out,.json,text/*"
            className="hidden"
            onChange={(e) => {
              handleFilePicked(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink transition hover:border-accent/40"
          >
            <Upload size={13} /> Mở file .log
          </button>
          <button
            type="button"
            onClick={() => {
              handleApplyRawText(DEMO_JAVA_ORACLE_LOG, 'Demo: Spring Boot + Oracle ORA-00060')
              toast.success('Đã nạp log mẫu!')
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
          >
            <FlaskConical size={13} className="text-accent-text" /> Log mẫu
          </button>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => setPasteDraftOpen((o) => !o)}
              className="inline-flex h-8 items-center rounded-lg border border-line bg-ground px-2.5 text-xs text-ink-muted transition hover:text-ink"
            >
              {pasteDraftOpen ? 'Ẩn ô dán' : 'Sửa log dán'}
            </button>
          )}
        </>
      )}

      <button
        type="button"
        onClick={() => {
          setAiPanelOpen((prev) => {
            const next = !prev
            setMobilePane(next ? 'ai' : 'logs')
            return next
          })
        }}
        title={aiPanelOpen ? 'Ẩn bảng Chẩn đoán AI' : 'Mở bảng Chẩn đoán AI'}
        className={cn(
          'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition',
          aiPanelOpen
            ? 'border-accent/40 bg-accent/10 text-accent-text'
            : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-ink',
        )}
      >
        <Sparkles size={13} className={aiPanelOpen ? 'text-accent-text' : 'text-ink-muted'} />
        <span>AI</span>
        {!aiPanelOpen && (ai.diagnosis || focusLabel) && (
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
        )}
      </button>
    </div>
  )
}
