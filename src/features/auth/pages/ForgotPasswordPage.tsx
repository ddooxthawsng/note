import { Link } from 'react-router-dom'
import { KeyRound, ShieldCheck } from 'lucide-react'
import AuthShell from '@/features/auth/components/AuthShell'
import { buttonVariants } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'

export default function ForgotPasswordPage() {
  return (
    <AuthShell title="Khôi phục mật khẩu" subtitle="Quy trình đặt lại do Admin xác thực">
      <div className="flex flex-col gap-3">
        <div className="rounded-lg border border-line bg-rail p-4 text-[13px] text-ink-body">
          <div className="mb-1.5 flex items-center gap-2 font-semibold text-ink">
            <ShieldCheck size={15} className="text-accent-text" />
            Quên mật khẩu?
          </div>
          <p className="leading-relaxed text-ink-muted">
            Hệ thống xác thực nội bộ không gửi email tự động. Hãy liên hệ Super Admin để vào{' '}
            <span className="font-medium text-ink">Quản lý Users</span> và bấm{' '}
            <span className="font-medium text-ink">Reset PW</span> (đặt lại về mật khẩu tạm{' '}
            <code className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-xs text-ink">
              12345678
            </code>
            ).
          </p>
        </div>

        <div className="rounded-lg border border-line bg-rail p-4 text-[13px] text-ink-body">
          <div className="mb-1.5 flex items-center gap-2 font-semibold text-ink">
            <KeyRound size={15} className="text-accent-text" />
            Đã đăng nhập được?
          </div>
          <p className="leading-relaxed text-ink-muted">
            Sau khi đăng nhập bằng mật khẩu tạm thời, mở mục{' '}
            <span className="font-medium text-ink">Cài đặt</span> để đổi sang mật khẩu mới của riêng bạn.
          </p>
        </div>

        <Link
          to="/login"
          className={cn(buttonVariants({ variant: 'primary', size: 'lg' }), 'mt-2 w-full')}
        >
          Quay lại đăng nhập
        </Link>
      </div>
    </AuthShell>
  )
}
