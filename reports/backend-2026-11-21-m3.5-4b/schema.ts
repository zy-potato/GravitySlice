// M3.5-4b 新表（与 sites/migrations/004_posts.sql 一致）；qa 需把这些并进 tests/support/fake-site-db.ts 的 SITE_SCHEMA
import { SITE_SCHEMA, type TableSchema } from '/Users/zy/Personal/引力切片GravitySlice/tests/support/fake-site-db.ts'

export const POST_TABLES: Record<string, TableSchema> = {
  posts: {
    columns: {
      id: 'uuid', author_id: 'text', title: 'text', text: 'text', images: 'jsonb', slice: 'text', city_id: 'text', place_id: 'text',
      place_name: 'text', place_city: 'text', aspect: 'text', like_count: 'integer', auto_hidden: 'boolean', created_at: 'timestamptz',
    },
    primaryKey: ['id'],
  },
  post_images: {
    columns: {
      id: 'uuid', uploader_id: 'text', content_type: 'text', width: 'integer', height: 'integer', bytes: 'integer', chunk_bytes: 'integer',
      chunk_count: 'integer', status: 'text', post_id: 'uuid', created_at: 'timestamptz', claimed_at: 'timestamptz',
    },
    primaryKey: ['id'],
  },
  post_image_chunks: { columns: { image_id: 'uuid', seq: 'integer', data: 'text' }, unique: [['image_id', 'seq']] },
  post_marks: {
    columns: { post_id: 'uuid', visitor_id: 'text', kind: 'text', created_at: 'timestamptz' },
    unique: [['post_id', 'visitor_id', 'kind']],
  },
}

export const FULL_SCHEMA = { ...SITE_SCHEMA, ...POST_TABLES }
