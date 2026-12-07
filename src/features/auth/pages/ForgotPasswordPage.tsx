import { Link } from 'react-router-dom'
import { KeyRound, ShieldCheck } from 'lucide-react'
import AuthShell from '@/features/auth/components/AuthShell'

export default function ForgotPasswordPage() {
  return (
    <AuthShell title="Reset password" subtitle="Admin-assisted password recovery">
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-stone-200 bg-stone-50/80 p-4 text-sm text-stone-700 dark:border-stone-700 dark:bg-stone-800/70 dark:text-stone-200">
          <div className="mb-2 flex items-center gap-2 font-semibold text-stone-900 dark:text-white">
            <ShieldCheck size={17} className="text-primary" />
            Quên mật khẩu?
          </div>
          <p className="leading-relaxed text-stone-600 dark:text-stone-300">
            Hệ thống xác thực nội bộ không gửi email tự động. Hãy liên hệ Super Admin để vào{' '}
            <span className="font-semibold">User Management</span> và bấm{' '}
            <span className="font-semibold">Reset PW</span> (đặt lại về mật khẩu mặc định{' '}
            <code className="rounded bg-stone-200/80 px-1.5 py-0.5 font-mono text-xs dark:bg-stone-700">12345678</code>).
          </p>
        </div>

        <div className="rounded-xl border border-stone-200 bg-stone-50/80 p-4 text-sm text-stone-700 dark:border-stone-700 dark:bg-stone-800/70 dark:text-stone-200">
          <div className="mb-1 flex items-center gap-2 font-semibold text-stone-900 dark:text-white">
            <KeyRound size={16} className="text-primary" />
            Đã đăng nhập được?
          </div>
          <p className="leading-relaxed text-stone-600 dark:text-stone-300">
            Sau khi đăng nhập bằng mật khẩu tạm thời, vào mục <span className="font-semibold">Settings</span> để đổi sang mật khẩu mới của riêng bạn.
          </p>
        </div>

        <Link
          to="/login"
          className="mt-1 rounded-xl bg-primary py-2.5 text-center text-sm font-semibold text-white shadow-md transition hover:bg-primary-hover active:scale-95"
        >
          Back to sign in
        </Link>
      </div>
    </AuthShell>
  )
}
