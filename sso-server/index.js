const express = require('express')
const cors = require('cors')
const crypto = require('crypto')
const app = express()

const PORT = Number(process.env.PORT || 8080)
const BASE_PATH = process.env.BASE_PATH || ''
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || `http://localhost:${PORT}`
const SSO_SESSION_COOKIE = 'sso_session'
const CODE_TTL_MS = 2 * 60 * 1000
const TOKEN_TTL_MS = 60 * 60 * 1000
const clients = {
  react: {
    name: 'React 业务系统',
    redirectUris: [`${PUBLIC_ORIGIN}/sso/react/sso/callback`],
    home: `${PUBLIC_ORIGIN}/sso/react/`,
  },
  vue: {
    name: 'Vue 业务系统',
    redirectUris: [`${PUBLIC_ORIGIN}/sso/vue/sso/callback`],
    home: `${PUBLIC_ORIGIN}/sso/vue/`,
  },
}
const users = [
  {
    id: 'u-1001',
    username: 'admin',
    password: 'admin123',
    name: '系统管理员',
    email: 'admin@example.com',
    role: '管理员',
  },
  {
    id: 'u-1002',
    username: 'demo',
    password: 'demo123',
    name: '演示用户',
    email: 'demo@example.com',
    role: '普通用户',
  },
]
const sessions = new Map()
const authCodes = new Map()
const accessTokens = new Map()
const allowedOrigins = new Set([
  PUBLIC_ORIGIN,
  ...Object.values(clients).map((client) => client.home),
])

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true)
        return
      }
      callback(new Error(`Origin ${origin} is not allowed by SSO CORS policy`))
    },
    credentials: true,
  }),
)
app.use(express.json())
app.use(express.urlencoded({ extended: false }))

function randomId() {
  return crypto.randomBytes(24).toString('base64url')
}

function parseCookies(cookieHeader = '') {
  return cookieHeader.split(';').reduce((cookies, part) => {
    const [rawKey, ...rawValue] = part.trim().split('=')
    if (!rawKey) return cookies
    cookies[rawKey] = decodeURIComponent(rawValue.join('='))
    return cookies
  }, {})
}

function getSession(req) {
  const cookies = parseCookies(req.headers.cookie)
  const sessionId = cookies[SSO_SESSION_COOKIE]
  if (!sessionId) return null
  const session = sessions.get(sessionId)
  if (!session) return null
  return { id: sessionId, ...session }
}

function setSessionCookie(res, sessionId) {
  res.setHeader(
    'Set-Cookie',
    `${SSO_SESSION_COOKIE}=${encodeURIComponent(
      sessionId,
    )}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`,
  )
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${SSO_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
  )
}

function publicUser(user) {
  const { password, ...safeUser } = user
  return safeUser
}

function getValidClient(clientId, redirectUri) {
  const client = clients[clientId]
  if (!client || !client.redirectUris.includes(redirectUri)) {
    return null
  }
  return client
}

function buildRedirect(redirectUri, params) {
  const url = new URL(redirectUri)
  Object.entries(params).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value)
  })
  return url.toString()
}

function issueCode({ clientId, redirectUri, userId, sessionId }) {
  const code = randomId()
  authCodes.set(code, {
    clientId,
    redirectUri,
    userId,
    sessionId,
    expiresAt: Date.now() + CODE_TTL_MS,
  })
  return code
}

function issueToken({ clientId, userId, sessionId }) {
  const accessToken = randomId()
  accessTokens.set(accessToken, {
    clientId,
    userId,
    sessionId,
    expiresAt: Date.now() + TOKEN_TTL_MS,
  })
  return accessToken
}

function revokeTokensBySession(sessionId) {
  for (const [token, record] of accessTokens.entries()) {
    if (record.sessionId === sessionId) {
      accessTokens.delete(token)
    }
  }
}

function renderLoginPage({ client, clientId, redirectUri, state, error = '' }) {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SSO 统一登录中心</title>
    <style>
      :root {
        color: #162033;
        background: #f6f7fb;
        font-family: Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      }
      body {
        margin: 0;
        min-height: 100svh;
        display: grid;
        place-items: center;
      }
      main {
        width: min(420px, calc(100vw - 32px));
        border: 1px solid #d9deea;
        border-radius: 8px;
        background: #fff;
        box-shadow: 0 18px 45px rgba(36, 48, 78, 0.12);
      }
      header, form, footer {
        padding: 28px;
      }
      header {
        border-bottom: 1px solid #edf0f6;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 26px;
        line-height: 1.2;
      }
      p {
        margin: 0;
        color: #637089;
      }
      label {
        display: grid;
        gap: 8px;
        margin-bottom: 16px;
        color: #33405a;
        font-size: 14px;
      }
      input {
        box-sizing: border-box;
        width: 100%;
        border: 1px solid #cbd3e2;
        border-radius: 6px;
        padding: 12px 14px;
        font: inherit;
      }
      input:focus {
        border-color: #2563eb;
        outline: 3px solid rgba(37, 99, 235, 0.14);
      }
      button {
        width: 100%;
        border: 0;
        border-radius: 6px;
        padding: 12px 14px;
        color: #fff;
        background: #2563eb;
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }
      .error {
        margin-bottom: 16px;
        border-radius: 6px;
        padding: 10px 12px;
        color: #9f1239;
        background: #fff1f2;
      }
      footer {
        border-top: 1px solid #edf0f6;
        font-size: 13px;
        color: #637089;
      }
      code {
        color: #111827;
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>SSO 统一登录中心</h1>
        <p>登录后将授权访问 ${client.name}</p>
      </header>
      <form method="post" action="${BASE_PATH}/login">
        ${error ? `<div class="error">${error}</div>` : ''}
        <input type="hidden" name="client_id" value="${clientId}" />
        <input type="hidden" name="redirect_uri" value="${redirectUri}" />
        <input type="hidden" name="state" value="${state || ''}" />
        <label>
          用户名
          <input name="username" value="admin" autocomplete="username" required />
        </label>
        <label>
          密码
          <input name="password" value="admin123" type="password" autocomplete="current-password" required />
        </label>
        <button type="submit">登录并授权</button>
      </form>
      <footer>演示账号：<code>admin / admin123</code> 或 <code>demo / demo123</code></footer>
    </main>
  </body>
</html>`
}

app.get(`${BASE_PATH}/health`, (req, res) => {
  res.json({ ok: true, service: 'sso-server' })
})

app.get(`${BASE_PATH}/authorize`, (req, res) => {
  const { client_id: clientId, redirect_uri: redirectUri, state } = req.query
  const client = getValidClient(clientId, redirectUri)

  if (!client) {
    res.status(400).send('非法客户端或回调地址')
    return
  }

  const session = getSession(req)
  if (!session) {
    res.type('html').send(renderLoginPage({ client, clientId, redirectUri, state }))
    return
  }

  const code = issueCode({ clientId, redirectUri, userId: session.userId, sessionId: session.id })
  res.redirect(buildRedirect(redirectUri, { code, state }))
})

app.post(`${BASE_PATH}/login`, (req, res) => {
  const { username, password, client_id: clientId, redirect_uri: redirectUri, state } = req.body
  const client = getValidClient(clientId, redirectUri)

  if (!client) {
    res.status(400).send('非法客户端或回调地址')
    return
  }

  const user = users.find((item) => item.username === username && item.password === password)
  if (!user) {
    res
      .status(401)
      .type('html')
      .send(renderLoginPage({ client, clientId, redirectUri, state, error: '用户名或密码错误' }))
    return
  }

  const sessionId = randomId()
  sessions.set(sessionId, { userId: user.id, createdAt: Date.now() })
  setSessionCookie(res, sessionId)

  const code = issueCode({ clientId, redirectUri, userId: user.id, sessionId })
  res.redirect(303, buildRedirect(redirectUri, { code, state }))
})

app.post(`${BASE_PATH}/api/token`, (req, res) => {
  const { code, client_id: clientId, redirect_uri: redirectUri } = req.body
  const record = authCodes.get(code)

  if (
    !record ||
    record.expiresAt < Date.now() ||
    record.clientId !== clientId ||
    record.redirectUri !== redirectUri
  ) {
    res.status(400).json({ message: '授权码无效或已过期' })
    return
  }

  authCodes.delete(code)
  const token = issueToken({
    clientId,
    userId: record.userId,
    sessionId: record.sessionId,
  })
  const user = users.find((item) => item.id === record.userId)

  res.json({
    access_token: token,
    token_type: 'Bearer',
    expires_in: TOKEN_TTL_MS / 1000,
    user: publicUser(user),
  })
})

app.get(`${BASE_PATH}/api/me`, (req, res) => {
  const authorization = req.headers.authorization || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  const record = accessTokens.get(token)

  if (!record || record.expiresAt < Date.now() || !sessions.has(record.sessionId)) {
    if (token) accessTokens.delete(token)
    res.status(401).json({ message: '登录状态无效，请重新登录' })
    return
  }

  const user = users.find((item) => item.id === record.userId)
  res.json({ user: publicUser(user), client_id: record.clientId })
})

app.post(`${BASE_PATH}/api/logout`, (req, res) => {
  const authorization = req.headers.authorization || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  const tokenRecord = token ? accessTokens.get(token) : null

  const session = getSession(req)
  const sessionId = session?.id || tokenRecord?.sessionId
  if (sessionId) {
    revokeTokensBySession(sessionId)
    sessions.delete(sessionId)
  }
  clearSessionCookie(res)

  res.json({ ok: true })
})

app.listen(PORT, () => {
  console.log(`SSO 中心运行在 http://127.0.0.1:${PORT}${BASE_PATH}`)
})
