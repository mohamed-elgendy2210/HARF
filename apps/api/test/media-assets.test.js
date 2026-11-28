import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MediaAssetService } from '../src/services/mediaAssetService.js';

function wavFile(sizeBytes) {
  const buffer = Buffer.alloc(sizeBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(sizeBytes - 8, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(44_100, 24);
  buffer.writeUInt32LE(88_200, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(sizeBytes - 44, 40);
  return buffer;
}

test('direct Blob finalization accepts a valid 4.5 MB audio file', async (t) => {
  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'harf-media-'));
  t.after(() => rm(storageDirectory, { recursive: true, force: true }));
  const assets = [];
  const repository = {
    findAssetByStorageName: async (storageName) => assets.find((asset) => asset.storageName === storageName) ?? null,
    createAsset: async (data) => {
      const asset = { ...data, _id: `asset-${assets.length + 1}` };
      assets.push(asset);
      return asset;
    }
  };
  const service = new MediaAssetService({ repository, storageDirectory });
  await service.initialize();
  const storageName = '123e4567-e89b-12d3-a456-426614174000';
  const buffer = wavFile(4.5 * 1024 * 1024);
  await service.storage.write(storageName, buffer, 'audio/wav');

  const asset = await service.uploadFromStorage({
    storageName,
    displayName: 'Test audio',
    kind: 'audio',
    createdBy: 'admin-id'
  });

  assert.equal(asset.sizeBytes, buffer.length);
  assert.equal(asset.mimeType, 'audio/wav');
  assert.equal(asset.kind, 'audio');
  assert.equal(await service.storage.exists(storageName), true);
});

test('R2 upload intents return a signed URL instead of a Vercel Blob token', async (t) => {
  const keys = ['R2_ACCOUNT_ID', 'R2_ENDPOINT', 'R2_BUCKET_NAME', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    R2_ENDPOINT: 'https://test-account.r2.cloudflarestorage.com',
    R2_BUCKET_NAME: 'harf-media',
    R2_ACCESS_KEY_ID: 'test-access-key',
    R2_SECRET_ACCESS_KEY: 'test-secret-key'
  });
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'harf-media-'));
  t.after(() => rm(storageDirectory, { recursive: true, force: true }));
  const service = new MediaAssetService({
    repository: {},
    storageDirectory
  });

  const intent = await service.createUploadIntent({ kind: 'image' });

  assert.match(intent.url, /^https:\/\/harf-media\.test-account\.r2\.cloudflarestorage\.com\/media-assets\//);
  assert.equal(intent.kind, 'image');
  assert.equal(intent.maximumSizeInBytes, 5 * 1024 * 1024);
  assert.equal(Object.hasOwn(intent, 'token'), false);
  assert.equal(Object.hasOwn(intent, 'pathname'), false);
});

test('direct Blob finalization removes files that fail server-side signature validation', async (t) => {
  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'harf-media-'));
  t.after(() => rm(storageDirectory, { recursive: true, force: true }));
  const service = new MediaAssetService({
    repository: {
      findAssetByStorageName: async () => null,
      createAsset: async () => assert.fail('invalid content must not create an asset')
    },
    storageDirectory
  });
  await service.initialize();
  const storageName = '123e4567-e89b-12d3-a456-426614174001';
  await service.storage.write(storageName, Buffer.from('not an audio file'), 'audio/mpeg');

  await assert.rejects(
    service.uploadFromStorage({
      storageName,
      displayName: 'Invalid audio',
      kind: 'audio',
      createdBy: 'admin-id'
    }),
    (error) => error.code === 'UNSUPPORTED_MEDIA_TYPE'
  );
  assert.equal(await service.storage.exists(storageName), false);
});

test('direct Blob replacement updates the existing asset and removes its previous file', async (t) => {
  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'harf-media-'));
  t.after(() => rm(storageDirectory, { recursive: true, force: true }));
  const originalStorageName = '123e4567-e89b-12d3-a456-426614174003';
  const original = {
    _id: 'asset-original',
    displayName: 'Existing audio',
    altText: 'Audio description',
    category: 'Sounds',
    tags: ['animal'],
    kind: 'audio',
    storageName: originalStorageName,
    active: true
  };
  const service = new MediaAssetService({
    repository: {
      findAssetByStorageName: async (storageName) => original.storageName === storageName ? original : null,
      findAsset: async (assetId) => assetId === original._id ? { ...original } : null,
      updateAsset: async (assetId, updates) => {
        if (assetId !== original._id) return null;
        Object.assign(original, updates);
        return { ...original };
      },
    },
    storageDirectory
  });
  await service.initialize();
  const storageName = '123e4567-e89b-12d3-a456-426614174002';
  await service.storage.write(originalStorageName, wavFile(48), 'audio/wav');
  await service.storage.write(storageName, wavFile(52), 'audio/wav');

  const asset = await service.replaceFromStorage({
    assetId: original._id,
    storageName,
    createdBy: 'admin-id'
  });

  assert.equal(asset.id, 'asset-original');
  assert.equal(asset.displayName, original.displayName);
  assert.equal(asset.altText, original.altText);
  assert.equal(asset.sizeBytes, 52);
  assert.match(asset.url, /^\/api\/v1\/media\/asset-original\?v=\d+$/);
  assert.equal(await service.storage.exists(originalStorageName), false);
  assert.equal(await service.storage.exists(storageName), true);
});

test('deleting an in-use asset removes its references, stored file, and database row', async (t) => {
  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'harf-media-'));
  t.after(() => rm(storageDirectory, { recursive: true, force: true }));
  const asset = {
    _id: 'asset-in-use',
    storageName: '123e4567-e89b-12d3-a456-426614174004'
  };
  const removed = [];
  const service = new MediaAssetService({
    repository: {
      findAsset: async (assetId) => assetId === asset._id ? asset : null,
      removeAssetReferences: async (assetId) => removed.push(`references:${assetId}`),
      deleteAsset: async (assetId) => removed.push(`record:${assetId}`)
    },
    storageDirectory
  });
  await service.initialize();
  await service.storage.write(asset.storageName, wavFile(48), 'audio/wav');

  await service.delete(asset._id);

  assert.deepEqual(removed, ['references:asset-in-use', 'record:asset-in-use']);
  assert.equal(await service.storage.exists(asset.storageName), false);
});
