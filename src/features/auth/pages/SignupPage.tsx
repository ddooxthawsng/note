import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import AuthShell from '@/features/auth/components/AuthShell'
import { Button, Input } from '@/shared/ui'
import { signUp } from '@/shared/services/authService'
import { validateSignUp, passwordStrength } from '@/shared/utils/validators'
import { cn } from '@/shared/utils/cn'
import { useAuth } from '@/shared/hooks/useAuth'

const strengthLabels = ['Quá yếu', 'Yếu', 'Trung bình', 'Tốt', 'Mạnh']
const strengthColors = [
  'bg-status-err',
  'bg-status-err',
  'bg-status-warn',
  'bg-accent',
  'bg-status-ok',
]

export default function SignupPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (user) navigate('/', { replace: true })
  }, [user, navigate])

  const strength = passwordStrength(password)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const err = validateSignUp({ displayName, email, password, confirm })
    if (err) return toast.error(err)
    setLoading(true)
    try {
      await signUp(email, password, displayName)
      toast.success('Đã tạo tài khoản')
      navigate('/', { replace: true })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell title="Tạo tài khoản" subtitle="Bắt đầu sử dụng FARO workspace">
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <div>
          <label htmlFor="signup-name" className="mb-1.5 block text-xs font-medium text-ink-body">
            Tên hiển thị
          </label>
          <Input
            id="signup-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
            placeholder="Nguyễn Văn A"
          />
        </div>
        <div>
          <label htmlFor="signup-email" className="mb-1.5 block text-xs font-medium text-ink-body">
            Email
          </label>
          <Input
            id="signup-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@example.com"
          />
        </div>
        <div>
          <label htmlFor="signup-password" className="mb-1.5 block text-xs font-medium text-ink-body">
            Mật khẩu
          </label>
          <Input
            id="signup-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            placeholder="••••••••"
          />
          {password && (
            <div className="mt-2">
              <div className="h-1 w-full overflow-hidden rounded-full bg-subtle">
                <div
                  className={cn(
                    'h-full w-full origin-left transition-[transform,background-color] duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-out)]',
                    strengthColors[strength],
                  )}
                  style={{ transform: `scaleX(${strength / 4})` }}
                />
              </div>
              <span className="mt-1 block text-[11px] text-ink-muted">
                {strengthLabels[strength]}
              </span>
            </div>
          )}
        </div>
        <div>
          <label htmlFor="signup-confirm" className="mb-1.5 block text-xs font-medium text-ink-body">
            Xác nhận mật khẩu
          </label>
          <Input
            id="signup-confirm"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            placeholder="••••••••"
          />
        </div>
        <Button type="submit" variant="primary" size="lg" loading={loading} className="mt-1 w-full">
          {loading ? 'Đang tạo…' : 'Tạo tài khoản'}
        </Button>
      </form>

      <p className="mt-5 text-center text-[13px] text-ink-muted">
        Đã có tài khoản?{' '}
        <Link to="/login" className="font-medium text-accent-text hover:underline">
          Đăng nhập
        </Link>
      </p>
    </AuthShell>
  )
}
