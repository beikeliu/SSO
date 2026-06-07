# SSO 统一登录系统设计说明

## 1. 系统目标

本项目实现了一套本地演示版 SSO（Single Sign-On，单点登录）统一登录系统。系统包含一个统一认证中心和两个独立业务前端：

- `sso-server`：统一登录认证中心，运行在 `http://localhost:8080`
- `vite-react`：React 业务系统 A，运行在 `http://localhost:5173`
- `vite-vue`：Vue 业务系统 B，运行在 `http://localhost:5174`

系统的核心目标是：

1. 用户只需要在 SSO 中心登录一次。
2. React 和 Vue 两个业务系统都不直接处理用户密码。
3. 业务系统通过授权码向 SSO 中心换取访问令牌。
4. 用户在任意业务系统退出后，SSO 中心会话失效，其他系统刷新后也会变为未登录。

这套系统参考了 OAuth2 授权码模式的基本思想，但为了本地演示和代码理解，做了适当简化。

## 2. 总体架构

整体架构分为三层：

```text
用户浏览器
  |
  | 访问业务系统
  v
React 业务系统 / Vue 业务系统
  |
  | 跳转到 SSO 中心登录
  v
SSO 统一登录中心
  |
  | 登录成功后携带授权码跳回业务系统
  v
业务系统用授权码换取 access_token
  |
  | 后续用 access_token 调用 /api/me 校验身份
  v
展示已登录业务页面
```

三个应用的职责如下。

| 模块 | 职责 |
| --- | --- |
| `sso-server` | 用户认证、SSO 会话管理、授权码签发、令牌签发、令牌校验、统一退出 |
| `vite-react` | React 业务系统，发起登录跳转、处理回调、保存本系统 token、展示业务页面 |
| `vite-vue` | Vue 业务系统，逻辑同 React，但作为另一个独立客户端验证单点登录效果 |

## 3. 后端设计

后端使用 Express 实现，入口文件是：

```text
sso-server/index.js
```

### 3.1 客户端注册

SSO 中心维护了一份客户端白名单：

```js
const clients = {
  react: {
    name: 'React 业务系统',
    redirectUris: ['http://localhost:5173/sso/callback'],
    home: 'http://localhost:5173',
  },
  vue: {
    name: 'Vue 业务系统',
    redirectUris: ['http://localhost:5174/sso/callback'],
    home: 'http://localhost:5174',
  },
}
```

每个客户端包含：

- `client_id`：客户端标识，例如 `react`、`vue`
- `redirect_uri`：登录成功后的合法回调地址
- `home`：业务系统源地址，用于 CORS 白名单

后端会校验 `client_id` 和 `redirect_uri` 是否匹配，防止恶意地址伪造回调。

### 3.2 用户存储

演示版使用内存数组保存用户：

```js
const users = [
  {
    id: 'u-1001',
    username: 'admin',
    password: 'admin123',
    name: '系统管理员',
    email: 'admin@example.com',
    role: '管理员',
  },
]
```

真实系统中不应明文保存密码，应改为：

- 数据库存储用户
- 密码哈希，例如 `bcrypt`
- 支持密码策略、锁定策略、多因素认证等

### 3.3 内存状态

后端用三个 `Map` 保存运行时状态：

| 名称 | 作用 |
| --- | --- |
| `sessions` | 保存 SSO 中心登录会话 |
| `authCodes` | 保存一次性授权码 |
| `accessTokens` | 保存业务系统访问令牌 |

示意关系如下：

```text
SSO Session
  sessionId
  userId
    |
    | 签发
    v
Authorization Code
  code
  clientId
  redirectUri
  userId
  sessionId
    |
    | 换取
    v
Access Token
  token
  clientId
  userId
  sessionId
```

授权码和访问令牌都绑定了 `sessionId`。因此当 SSO 会话退出时，可以一次性撤销同一会话下所有业务系统 token。

## 4. 核心接口设计

### 4.1 `GET /authorize`

业务系统发起登录时跳转到该接口。

请求参数：

| 参数 | 说明 |
| --- | --- |
| `client_id` | 客户端标识 |
| `redirect_uri` | 登录成功回调地址 |
| `state` | 前端生成的随机状态值，用于防止回调串改 |

处理逻辑：

1. 校验 `client_id` 和 `redirect_uri` 是否合法。
2. 检查浏览器是否已有 SSO 中心 cookie。
3. 如果没有 SSO 会话，返回登录页面。
4. 如果已有 SSO 会话，直接签发授权码并跳回业务系统。

也就是说，第二个业务系统能实现“无需重新输入密码”，就是因为这里识别到了 SSO 中心 cookie。

### 4.2 `POST /login`

SSO 登录表单提交到该接口。

请求参数：

| 参数 | 说明 |
| --- | --- |
| `username` | 用户名 |
| `password` | 密码 |
| `client_id` | 客户端标识 |
| `redirect_uri` | 回调地址 |
| `state` | 登录前保存的状态值 |

处理逻辑：

1. 校验客户端是否合法。
2. 校验用户名密码。
3. 创建 SSO 中心会话 `sessionId`。
4. 通过 `Set-Cookie` 写入 `sso_session`。
5. 签发一次性授权码。
6. 通过 `303` 重定向回业务系统回调地址。

Cookie 设置：

```text
HttpOnly; SameSite=Lax; Path=/; Max-Age=86400
```

其中：

- `HttpOnly`：前端 JS 不能直接读取，降低 XSS 风险。
- `SameSite=Lax`：允许普通顶级跳转携带 cookie，适合本地 SSO 跳转演示。

### 4.3 `POST /api/token`

业务系统拿到授权码后调用该接口换取访问令牌。

请求体：

```json
{
  "code": "授权码",
  "client_id": "react",
  "redirect_uri": "http://localhost:5173/sso/callback"
}
```

处理逻辑：

1. 查找授权码。
2. 校验授权码是否存在、是否过期。
3. 校验授权码绑定的 `client_id` 和 `redirect_uri` 是否与请求一致。
4. 删除授权码，保证授权码只能使用一次。
5. 签发访问令牌。
6. 返回用户基本信息和 token。

授权码只能用一次，这是系统安全设计的一部分。如果同一个授权码重复提交，后端会返回“授权码无效或已过期”。

### 4.4 `GET /api/me`

业务系统用本地保存的 access token 调用该接口校验当前用户。

请求头：

```text
Authorization: Bearer <access_token>
```

处理逻辑：

1. 校验 token 是否存在。
2. 校验 token 是否过期。
3. 校验 token 绑定的 SSO session 是否仍然存在。
4. 返回当前用户信息。

如果用户已经在另一个系统退出登录，SSO session 会被删除。此时即使当前系统本地还有旧 token，刷新页面调用 `/api/me` 时也会返回 `401`。

### 4.5 `POST /api/logout`

任意业务系统退出时调用该接口。

处理逻辑：

1. 根据请求中的 token 找到对应 `sessionId`。
2. 或者根据 SSO cookie 找到当前 `sessionId`。
3. 删除该 SSO session。
4. 删除该 session 下签发过的所有 access token。
5. 清除浏览器中的 `sso_session` cookie。

这就是“统一退出”的实现基础。

## 5. 前端设计

两个前端实现逻辑基本一致，只是技术栈不同。

### 5.1 React 业务系统

核心文件：

```text
vite-react/src/App.tsx
```

React 端配置：

```ts
const SSO_ORIGIN = 'http://localhost:8080'
const CLIENT_ID = 'react'
const REDIRECT_URI = 'http://localhost:5173/sso/callback'
const TOKEN_KEY = 'react_sso_access_token'
```

React 端负责：

1. 页面加载时检查 URL 中是否有授权码。
2. 如果有授权码，则调用 `/api/token` 换 token。
3. 如果没有授权码，则读取本地 `localStorage` 中的 token。
4. 有 token 时调用 `/api/me` 校验身份。
5. 未登录时展示“前往 SSO 登录”按钮。
6. 退出时调用 `/api/logout` 并删除本地 token。

### 5.2 Vue 业务系统

核心文件：

```text
vite-vue/src/App.vue
```

Vue 端配置：

```ts
const SSO_ORIGIN = 'http://localhost:8080'
const CLIENT_ID = 'vue'
const REDIRECT_URI = 'http://localhost:5174/sso/callback'
const TOKEN_KEY = 'vue_sso_access_token'
```

Vue 端逻辑与 React 基本一致：

1. 发起 SSO 登录跳转。
2. 处理回调授权码。
3. 保存自己的 access token。
4. 调用 `/api/me` 获取用户。
5. 调用 `/api/logout` 退出。

## 6. 登录流程

以用户先访问 React 系统为例。

```text
1. 用户访问 http://localhost:5173
2. React 发现本地没有 token，显示登录按钮
3. 用户点击“前往 SSO 登录”
4. 浏览器跳转到：
   http://localhost:8080/authorize?client_id=react&redirect_uri=...&state=...
5. SSO 中心发现没有登录会话，展示登录页
6. 用户输入账号密码
7. SSO 中心创建 session，并写入 sso_session cookie
8. SSO 中心签发授权码 code
9. 浏览器跳回：
   http://localhost:5173/sso/callback?code=...&state=...
10. React 校验 state
11. React 调用 /api/token 换取 access_token
12. React 保存 token 并展示已登录页面
```

用户再访问 Vue 系统时：

```text
1. 用户访问 http://localhost:5174
2. Vue 本地没有 token，显示登录按钮
3. 用户点击“前往 SSO 登录”
4. 浏览器跳转到 /authorize
5. SSO 中心发现浏览器已经有 sso_session cookie
6. 不再展示登录页，直接签发 Vue 客户端的授权码
7. 浏览器跳回 Vue 系统
8. Vue 使用授权码换取自己的 access_token
9. Vue 展示已登录页面
```

这就是单点登录的核心效果：用户只输入一次账号密码，不同业务系统各自获得自己的访问令牌。

## 7. 退出流程

以用户在 Vue 系统点击退出为例。

```text
1. 用户在 Vue 系统点击退出
2. Vue 调用 POST /api/logout，并携带自己的 access_token
3. SSO 中心根据 token 找到 sessionId
4. SSO 中心删除该 session
5. SSO 中心撤销同一 session 下所有 token，包括 React token 和 Vue token
6. Vue 删除本地 token，回到未登录状态
7. React 页面如果已经打开，不会被主动推送下线
8. React 页面刷新后调用 /api/me
9. 后端发现 token 对应的 session 已不存在，返回 401
10. React 删除本地 token，回到未登录状态
```

当前系统没有做定时校验和实时下线推送，这是有意设计的：

- 避免频繁请求后端。
- 更符合当前演示需求。
- 退出后其他系统刷新时发现失效即可。

如果要做更强的安全控制，可以增加：

- 前端定时校验
- 页面 focus 时校验
- WebSocket/SSE 主动通知下线
- 后端接口每次都强制校验 token 状态

本项目目前采用“刷新时发现退出”的方案。

## 8. State 参数设计

前端在发起登录前会生成随机 `state`，并保存到 `sessionStorage`。

登录回调后，前端会比较：

```text
URL 中返回的 state === sessionStorage 中保存的 state
```

如果不一致，则拒绝处理该登录回调。

这样可以防止一部分登录回调被篡改或跨站请求伪造问题。

## 9. React 授权码幂等处理

React 开发模式下启用了 `StrictMode`。在开发环境中，React 可能会让 `useEffect` 执行两次，用来帮助发现副作用问题。

授权码本身只能使用一次。如果同一个授权码被换取两次：

```text
第一次：成功
第二次：失败，提示授权码无效或已过期
```

因此 React 端增加了幂等处理：

```ts
const codeExchangePromises = new Map<string, Promise<{ access_token: string; user: User }>>()
```

同一个授权码只会发起一次 `/api/token` 请求。第二次 effect 执行时，会复用第一次请求的 Promise，避免误报“授权码过期”。

## 10. 安全设计点

当前系统已经包含以下基础安全设计：

1. 客户端白名单校验。
2. 回调地址白名单校验。
3. 授权码短有效期。
4. 授权码一次性使用。
5. access token 有有效期。
6. token 绑定 SSO session。
7. 退出时按 session 撤销所有 token。
8. SSO cookie 使用 `HttpOnly`。
9. 登录回调校验 `state`。

## 11. 当前演示版限制

为了让代码简单清晰，本项目没有引入数据库、Redis、JWT 或完整 OAuth2/OIDC 组件。因此还有一些生产环境需要补充的能力：

1. 用户、会话、授权码和 token 都在内存中，服务重启后会丢失。
2. 密码明文存储，仅适合本地演示。
3. access token 不是 JWT，而是随机字符串。
4. 没有 refresh token。
5. 没有 HTTPS。
6. 没有真正的后端业务 API 权限模型。
7. 没有多租户、客户端密钥、PKCE。
8. 没有审计日志持久化。
9. 没有接入第三方身份源，例如 LDAP、企业微信、飞书、GitHub OAuth。

如果要升级为更接近生产的版本，可以考虑：

- 使用 Redis 保存 session、authorization code、token。
- 使用数据库保存用户和客户端注册信息。
- 密码使用 `bcrypt` 哈希。
- 引入 JWT 或 opaque token introspection。
- 支持 PKCE。
- 使用 HTTPS。
- 支持 OIDC 标准接口，例如 `/.well-known/openid-configuration`、`/userinfo`。
- 增加审计日志和后台管理页面。

## 12. 本地运行方式

分别进入三个目录启动：

```bash
cd sso-server
npm run dev
```

```bash
cd vite-react
npm run dev
```

```bash
cd vite-vue
npm run dev
```

访问地址：

```text
SSO 中心：http://localhost:8080
React 系统：http://localhost:5173
Vue 系统：http://localhost:5174
```

演示账号：

```text
admin / admin123
demo / demo123
```

## 13. 推荐测试路径

### 13.1 单点登录

1. 打开 React 系统：`http://localhost:5173`
2. 点击“前往 SSO 登录”
3. 输入 `admin / admin123`
4. 登录成功进入 React
5. 打开 Vue 系统：`http://localhost:5174`
6. 点击“前往 SSO 登录”
7. 不需要再次输入密码，直接进入 Vue

### 13.2 统一退出

1. React 和 Vue 都处于已登录状态。
2. 在 Vue 点击退出。
3. Vue 立即回到未登录状态。
4. 刷新 React 页面。
5. React 发现 token 失效，回到未登录状态。

## 14. 设计总结

这套系统的核心思想是：

```text
登录状态集中在 SSO 中心，
业务系统只持有由 SSO 中心签发的访问令牌。
```

业务系统不保存密码，也不直接认证用户身份。它只负责：

1. 把用户带到 SSO 中心登录。
2. 接收 SSO 中心返回的授权码。
3. 用授权码换 token。
4. 用 token 获取用户信息。

SSO 中心负责：

1. 认证用户。
2. 管理中心会话。
3. 签发授权码。
4. 签发和校验 token。
5. 在退出时撤销同一会话下所有 token。

因此，该项目完整演示了常规 SSO 系统最关键的登录、跨系统免登、回调换 token、统一退出和刷新后失效逻辑。
