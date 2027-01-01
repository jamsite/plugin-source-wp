const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { once } = require('events')
const test = require('ava').default
const plugin = require('..')

const CONTENT = {
  '/types': { post: { rest_base: 'posts' }, movie: {}, secret: { rest_base: 'secrets' } },
  '/posts': [[{ id: 1 }], [{ id: 2 }], [{ id: 3 }]],
  '/movie': [[{ id: 4 }]]
}

const EXPECTED = {
  post: [{ id: 1 }, { id: 2 }, { id: 3 }],
  movie: [{ id: 4 }]
}

test.beforeEach(async (t) => {
  const requests = []
  const server = http.createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost')
    const content = CONTENT[pathname]
    requests.push(req.url)

    if (!content) {
      res.statusCode = 401
      return res.end('{}')
    }
    if (!Array.isArray(content)) return res.end(JSON.stringify(content))

    res.setHeader('X-WP-TotalPages', content.length)
    res.end(JSON.stringify(content[Number(searchParams.get('page') || 1) - 1]))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')

  const varDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-source-wp-'))
  Object.assign(t.context, {
    requests,
    server,
    varDir,
    endpoint: `http://127.0.0.1:${server.address().port}`
  })
})

test.afterEach.always((t) => {
  t.context.server.close()
  fs.rmSync(t.context.varDir, { recursive: true, force: true })
})

async function load (t, options) {
  const data = {}
  plugin.setOptions({ endpoint: t.context.endpoint, exclude: ['secret'], ...options })
  await plugin.onAfterLoadRes({
    config: { paths: { var: t.context.varDir } },
    dataContext: { addStatic: (name, value) => { data[name] = value } }
  })
  return data
}

test.serial('loads all pages of all content types, then uses cache', async (t) => {
  t.deepEqual(await load(t), EXPECTED)
  t.is(t.context.requests.length, 5)

  t.deepEqual(await load(t), EXPECTED)
  t.is(t.context.requests.length, 5)

  t.deepEqual(await load(t, { refreshCache: true }), EXPECTED)
  t.is(t.context.requests.length, 10)
})

test.serial('does not write cache when it is disabled', async (t) => {
  t.deepEqual(await load(t, { useCache: false }), EXPECTED)
  t.deepEqual(fs.readdirSync(t.context.varDir), [])
})

test.serial('fails when a content type is not available', async (t) => {
  await t.throwsAsync(load(t, { exclude: [] }), {
    message: /Unexpected status code: 401 .*secrets/
  })
})
