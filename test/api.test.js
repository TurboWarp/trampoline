const {test, beforeEach} = require('node:test');
const assert = require('node:assert');
const supertest = require('supertest');
const app = require('../src/server');
const sharp = require('sharp');
const request = supertest(app);
const {removeEverything} = require('../src/api');
const client = require('@prometheus-io/client');
const metrics = require('../src/metrics');

const cacheLookups = async (type) => {
  const {values} = await metrics.cacheLookups.get();
  return values
    .filter((i) => i.labels.type === type)
    .reduce((sum, i) => sum + i.value, 0);
};

beforeEach(() => {
  client.register.resetMetrics();
  removeEverything();
});

test('project API', async () => {
  const res = await request.get('/api/projects/104')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.strictEqual(res.body.id, 104);
  assert.strictEqual(await cacheLookups('projects'), 1);
});

test('project API (/proxy)', async () => {
  const res = await request.get('/proxy/projects/104')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.strictEqual(res.body.id, 104);
  assert.strictEqual(await cacheLookups('projects'), 1);
});

test('user API', async () => {
  const res = await request.get('/api/users/griffpatch')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.strictEqual(res.body.id, 1882674);
  assert.strictEqual(await cacheLookups('users'), 1);
});

test('user API (/proxy)', async () => {
  const res = await request.get('/proxy/users/griffpatch')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.strictEqual(res.body.id, 1882674);
  assert.strictEqual(await cacheLookups('users'), 1);
});

test('studio projects', async () => {
  const firstPage = await request.get('/api/studios/15926401/projects?offset=0')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.ok(Array.isArray(firstPage.body));
  assert.ok(firstPage.body.length > 10);
  assert.strictEqual(await cacheLookups('studio_pages'), 1);
  const secondPage = await request.get('/api/studios/15926401/projects?offset=1')
    .expect(200);
  assert.deepStrictEqual(secondPage.body[0], firstPage.body[1]);
  assert.strictEqual(await cacheLookups('studio_pages'), 2);
});

test('studio projects (/proxy)', async () => {
  const firstPage = await request.get('/proxy/studios/15926401/projects?offset=0')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.ok(Array.isArray(firstPage.body));
  assert.ok(firstPage.body.length > 10);
  assert.strictEqual(await cacheLookups('studio_pages'), 1);
  const secondPage = await request.get('/proxy/studios/15926401/projects?offset=1')
    .expect(200);
  assert.deepStrictEqual(secondPage.body[0], firstPage.body[1]);
  assert.strictEqual(await cacheLookups('studio_pages'), 2);
});

const expectImage = (res, format, width, height) => {
  return sharp(res.body)
    .metadata()
    .then((metadata) => {
      if (metadata.format !== format) throw new Error('Unexpected format');
      if (metadata.width !== width) throw new Error('Unexpected width');
      if (metadata.height !== height) throw new Error('Unexpected height');
    });
};

test('thumbnails', async () => {
  await request.get('/thumbnails/1')
    .expect('Content-Type', 'image/jpeg')
    .expect(200)
    .expect('Vary', /accept/i)
    .then((res) => expectImage(res, 'jpeg', 480, 360));
  await request.get('/thumbnails/1')
    .set('Accept', '*/*')
    .expect('Content-Type', 'image/jpeg')
    .expect(200)
    .then((res) => expectImage(res, 'jpeg', 480, 360));
  await request.get('/thumbnails/1')
    .set('Accept', 'image/webp')
    .expect('Content-Type', 'image/webp')
    .expect(200)
    .then((res) => expectImage(res, 'webp', 480, 360));
  await request.get('/thumbnails/1')
    .set('Accept', 'image/webp,*/*;q=0.8')
    .expect('Content-Type', 'image/webp')
    .expect(200)
    .then((res) => expectImage(res, 'webp', 480, 360));
  await request.get('/thumbnails/1?width=240&height=180')
    .set('Accept', 'image/webp,*/*;q=0.8')
    .expect('Content-Type', 'image/webp')
    .expect(200)
    .then((res) => expectImage(res, 'webp', 240, 180));
  await request.get('/thumbnails/1?width=481&height=361')
    .expect(400);
  await request.get('/thumbnails/1?width=0&height=0')
    .expect(400);
  await request.get('/thumbnails/1?width=-4')
    .expect(400);
  await request.get('/thumbnails/1?width=100.5&height=80')
    .expect(400);
  await request.get('/thumbnails/1?width=a')
    .expect(400);
  await request.get('/thumbnails/1?width=240')
    .expect(200)
    .then((res) => expectImage(res, 'jpeg', 240, 360));
  assert.strictEqual(await cacheLookups('thumbnails'), 6);
});

test('avatars', async () => {
  await request.get('/avatars/139')
    .expect('Content-Type', 'image/png')
    .expect(200)
    .then((res) => expectImage(res, 'png', 60, 60));
  assert.strictEqual(await cacheLookups('avatars'), 1);
});

test('avatars by username', async () => {
  await request.get('/avatars/by-username/TestMuffin')
    .expect('Content-Type', 'image/png')
    .expect(200)
    .then((res) => expectImage(res, 'png', 60, 60));
  assert.strictEqual(await cacheLookups('users'), 1);
  assert.strictEqual(await cacheLookups('avatars'), 1);
});

test('translate', async () => {
  const data = await request.get('/translate/translate?language=en&text=test')
    .expect('Content-Type', /json/)
    .expect(200);
  assert.strictEqual(data.body.result, 'test');
  assert.strictEqual(await cacheLookups('translate'), 1);
});

test('tts', async () => {
  const res = await request.get('/tts/synth?locale=en-US&gender=female&text=hello')
    .buffer(true)
    .parse((res, callback) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    })
    .expect('Content-Type', 'audio/mpeg')
    .expect(200);
  assert.ok(Buffer.isBuffer(res.body));
  assert.ok(res.body.length > 1000);
  assert.strictEqual(res.body.subarray(0, 3).toString(), 'ID3');
  assert.strictEqual(await cacheLookups('tts'), 1);

  await request.get('/tts/synth?locale=xx-XX&gender=female&text=hello')
    .expect('Content-Type', /json/)
    .expect(400);
  await request.get('/tts/synth?locale=en-US&gender=other&text=hello')
    .expect('Content-Type', /json/)
    .expect(400);
  await request.get('/tts/synth?locale=en-US&gender=female')
    .expect('Content-Type', /json/)
    .expect(400);
  assert.strictEqual(await cacheLookups('tts'), 1);
});
