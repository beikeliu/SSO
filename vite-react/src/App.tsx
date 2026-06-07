import { useEffect, useMemo, useState } from 'react'
import reactLogo from './assets/react.svg'
import './App.css'

const SSO_ORIGIN = `${window.location.origin}/sso-api`
const CLIENT_ID = 'react'
const REDIRECT_URI = `${window.location.origin}/sso/react/sso/callback`
const TOKEN_KEY = 'react_sso_access_token'

type User = {
  id: string
  username: string
  name: string
  email: string
  role: string
}

type SessionState =
  | { status: 'checking' }
  | { status: 'guest'; message?: string }
  | { status: 'authenticated'; user: User }
  | { status: 'error'; message: string }

const codeExchangePromises = new Map<string, Promise<{ access_token: string; user: User }>>()

function createState() {
  const value = crypto.randomUUID()
  sessionStorage.setItem('react_sso_state', value)
  return value
}

function startLogin() {
  const state = createState()
  const url = new URL(`${SSO_ORIGIN}/authorize`)
  url.searchParams.set('client_id', CLIENT_ID)
  url.searchParams.set('redirect_uri', REDIRECT_URI)
  url.searchParams.set('state', state)
  window.location.href = url.toString()
}

async function exchangeCode(code: string) {
  const response = await fetch(`${SSO_ORIGIN}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      code,
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
    }),
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.message || '授权码换取令牌失败')
  }

  return response.json() as Promise<{ access_token: string; user: User }>
}

function exchangeCodeOnce(code: string) {
  const pendingExchange = codeExchangePromises.get(code)
  if (pendingExchange) return pendingExchange

  const exchange = exchangeCode(code).finally(() => {
    codeExchangePromises.delete(code)
  })
  codeExchangePromises.set(code, exchange)
  return exchange
}

async function loadUser(token: string) {
  const response = await fetch(`${SSO_ORIGIN}/api/me`, {
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!response.ok) {
    localStorage.removeItem(TOKEN_KEY)
    throw new Error('登录状态已失效')
  }

  return response.json() as Promise<{ user: User }>
}

function App() {
  const [session, setSession] = useState<SessionState>({ status: 'checking' })
  const metrics = useMemo(
    () => [
      ['今日访问', '12,840'],
      ['已接入系统', '2'],
      ['单点登录成功率', '99.98%'],
    ],
    [],
  )

  useEffect(() => {
    let active = true

    async function bootstrap() {
      const params = new URLSearchParams(window.location.search)
      const code = params.get('code')
      const state = params.get('state')

      try {
        if (code) {
          const expectedState = sessionStorage.getItem('react_sso_state')
          if (expectedState && state !== expectedState) {
            throw new Error('登录状态校验失败，请重新发起登录')
          }

          const payload = await exchangeCodeOnce(code)
          localStorage.setItem(TOKEN_KEY, payload.access_token)
          sessionStorage.removeItem('react_sso_state')
          window.history.replaceState({}, document.title, import.meta.env.BASE_URL)
          if (active) setSession({ status: 'authenticated', user: payload.user })
          return
        }

        const token = localStorage.getItem(TOKEN_KEY)
        if (!token) {
          if (active) setSession({ status: 'guest' })
          return
        }

        const payload = await loadUser(token)
        if (active) setSession({ status: 'authenticated', user: payload.user })
      } catch (error) {
        if (active) {
          setSession({
            status: 'guest',
            message: error instanceof Error ? error.message : '登录失败',
          })
        }
      }
    }

    bootstrap()
    return () => {
      active = false
    }
  }, [])

  async function logout() {
    const token = localStorage.getItem(TOKEN_KEY)
    localStorage.removeItem(TOKEN_KEY)
    await fetch(`${SSO_ORIGIN}/api/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }).catch(() => undefined)
    setSession({ status: 'guest', message: '已退出统一登录' })
  }

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src={reactLogo} alt="" />
          <div>
            <strong>React Portal</strong>
            <span>业务系统 A</span>
          </div>
        </div>
        <nav aria-label="主导航">
          <a className="active" href="#dashboard">
            总览
          </a>
          <a href="#tickets">审批</a>
          <a href="#apps">应用</a>
          <a href="#audit">审计</a>
        </nav>
      </aside>

      <section className="workspace" id="dashboard">
        <header className="topbar">
          <div>
            <p className="eyebrow">SSO Connected</p>
            <h1>统一身份工作台</h1>
          </div>
          {session.status === 'authenticated' ? (
            <button className="secondary" type="button" onClick={logout}>
              退出
            </button>
          ) : (
            <button type="button" onClick={startLogin}>
              统一登录
            </button>
          )}
        </header>

        {session.status === 'checking' ? (
          <section className="panel status-panel">正在检查登录状态...</section>
        ) : session.status === 'authenticated' ? (
          <>
            <section className="panel profile">
              <div>
                <p className="eyebrow">当前用户</p>
                <h2>{session.user.name}</h2>
                <p>
                  {session.user.email} · {session.user.role}
                </p>
              </div>
              <span className="badge">Token 已签发</span>
            </section>

            <section className="metrics" aria-label="关键指标">
              {metrics.map(([label, value]) => (
                <article className="panel metric" key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </article>
              ))}
            </section>

            <section className="panel table-panel">
              <div className="section-title">
                <h2>近期授权记录</h2>
                <span>React client_id: {CLIENT_ID}</span>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>系统</th>
                    <th>动作</th>
                    <th>结果</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>React 业务系统</td>
                    <td>授权码登录</td>
                    <td>成功</td>
                    <td>刚刚</td>
                  </tr>
                  <tr>
                    <td>SSO 中心</td>
                    <td>令牌校验</td>
                    <td>成功</td>
                    <td>1 分钟内</td>
                  </tr>
                </tbody>
              </table>
            </section>
          </>
        ) : (
          <section className="panel sign-in">
            <p className="eyebrow">需要身份认证</p>
            <h2>从统一登录中心进入 React 业务系统</h2>
            <p>{session.message || '登录一次后，再打开 Vue 业务系统会自动完成授权回跳。'}</p>
            <button type="button" onClick={startLogin}>
              前往 SSO 登录
            </button>
          </section>
        )}
      </section>
    </main>
  )
}

export default App
