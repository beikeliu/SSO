<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import vueLogo from './assets/vue.svg'

const SSO_ORIGIN = `${window.location.origin}/sso-api`
const CLIENT_ID = 'vue'
const REDIRECT_URI = `${window.location.origin}/sso/vue/sso/callback`
const TOKEN_KEY = 'vue_sso_access_token'

type User = {
  id: string
  username: string
  name: string
  email: string
  role: string
}

type SessionStatus = 'checking' | 'guest' | 'authenticated'

const status = ref<SessionStatus>('checking')
const user = ref<User | null>(null)
const message = ref('')
const metrics = computed(() => [
  ['在线用户', user.value ? '1' : '0'],
  ['授权应用', '2'],
  ['会话来源', 'SSO'],
])

function createState() {
  const value = crypto.randomUUID()
  sessionStorage.setItem('vue_sso_state', value)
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

async function bootstrap() {
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  const state = params.get('state')

  try {
    if (code) {
      const expectedState = sessionStorage.getItem('vue_sso_state')
      if (expectedState && state !== expectedState) {
        throw new Error('登录状态校验失败，请重新登录')
      }

      const payload = await exchangeCode(code)
      localStorage.setItem(TOKEN_KEY, payload.access_token)
      sessionStorage.removeItem('vue_sso_state')
      window.history.replaceState({}, document.title, import.meta.env.BASE_URL)
      user.value = payload.user
      status.value = 'authenticated'
      return
    }

    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) {
      status.value = 'guest'
      return
    }

    const payload = await loadUser(token)
    user.value = payload.user
    status.value = 'authenticated'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '登录失败'
    status.value = 'guest'
  }
}

async function logout() {
  const token = localStorage.getItem(TOKEN_KEY)
  localStorage.removeItem(TOKEN_KEY)
  await fetch(`${SSO_ORIGIN}/api/logout`, {
    method: 'POST',
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  }).catch(() => undefined)
  user.value = null
  message.value = '已退出统一登录'
  status.value = 'guest'
}

onMounted(bootstrap)
</script>

<template>
  <main class="shell">
    <aside class="sidebar">
      <div class="brand">
        <img :src="vueLogo" alt="" />
        <div>
          <strong>Vue Console</strong>
          <span>业务系统 B</span>
        </div>
      </div>
      <nav aria-label="主导航">
        <a class="active" href="#overview">总览</a>
        <a href="#members">成员</a>
        <a href="#policies">策略</a>
        <a href="#logs">日志</a>
      </nav>
    </aside>

    <section id="overview" class="workspace">
      <header class="topbar">
        <div>
          <p class="eyebrow">SSO Connected</p>
          <h1>组织权限控制台</h1>
        </div>
        <button v-if="status === 'authenticated'" class="secondary" type="button" @click="logout">
          退出
        </button>
        <button v-else type="button" @click="startLogin">统一登录</button>
      </header>

      <section v-if="status === 'checking'" class="panel status-panel">正在检查登录状态...</section>

      <template v-else-if="status === 'authenticated' && user">
        <section class="panel profile">
          <div>
            <p class="eyebrow">当前用户</p>
            <h2>{{ user.name }}</h2>
            <p>{{ user.email }} · {{ user.role }}</p>
          </div>
          <span class="badge">SSO 会话有效</span>
        </section>

        <section class="metrics" aria-label="关键指标">
          <article v-for="[label, value] in metrics" :key="label" class="panel metric">
            <span>{{ label }}</span>
            <strong>{{ value }}</strong>
          </article>
        </section>

        <section class="panel table-panel">
          <div class="section-title">
            <h2>应用访问矩阵</h2>
            <span>Vue client_id: {{ CLIENT_ID }}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>应用</th>
                <th>权限</th>
                <th>状态</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Vue 业务系统</td>
                <td>{{ user.role }}</td>
                <td>已授权</td>
                <td>通过授权码换取访问令牌</td>
              </tr>
              <tr>
                <td>React 业务系统</td>
                <td>共享身份</td>
                <td>可访问</td>
                <td>复用 SSO 中心登录态</td>
              </tr>
            </tbody>
          </table>
        </section>
      </template>

      <section v-else class="panel sign-in">
        <p class="eyebrow">需要身份认证</p>
        <h2>从统一登录中心进入 Vue 业务系统</h2>
        <p>{{ message || '如果已经在 React 业务系统登录，这里会直接完成授权回跳。' }}</p>
        <button type="button" @click="startLogin">前往 SSO 登录</button>
      </section>
    </section>
  </main>
</template>
