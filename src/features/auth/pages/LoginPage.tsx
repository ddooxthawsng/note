import { useEffect, useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import toast from 'react-hot-toast'
import AuthShell from '@/features/auth/components/AuthShell'
import { Button, Input } from '@/shared/ui'
import { signIn } from '@/shared/services/authService'
import { validateSignIn } from '@/shared/utils/validators'
import { useAuth } from '@/shared/hooks/useAuth'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const from = (location.state as { from?: { pathname: string } })?.from?.pathname || '/'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (user) navigate(from, { replace: true })
  }, [user, from, navigate])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const err = validateSignIn({ email, password })
    if (err) return toast.error(err)
    setLoading(true)
    try {
      await signIn(email, password)
      toast.success('Đã đăng nhập thành công')
      navigate(from, { replace: true })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell title="Đăng nhập" subtitle="Truy cập FARO workspace của bạn">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-xs font-medium text-ink-body">
            Email
          </label>
          <Input
            id="login-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@example.com"
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="login-password" className="text-xs font-medium text-ink-body">
              Mật khẩu
            </label>
            <Link
              to="/forgot-password"
              className="text-xs font-medium text-accent-text hover:underline"
            >
              Quên mật khẩu?
            </Link>
          </div>
          <Input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="••••••••"
          />
        </div>
        <Button type="submit" variant="primary" size="lg" loading={loading} className="mt-1 w-full">
          {loading ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </Button>
      </form>

      <p className="mt-5 text-center text-[13px] text-ink-muted">
        Chưa có tài khoản?{' '}
        <Link to="/signup" className="font-medium text-accent-text hover:underline">
          Đăng ký
        </Link>
      </p>
    </AuthShell>
  )
}
