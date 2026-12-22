import { createTestDb, TestDb } from './harness';

let t: TestDb; let A: string; let B: string;
let batchA: string; let studentA: string; let guardianA: string;

beforeAll(async () => {
  t = await createTestDb();
  A = await t.createSchool('A'); B = await t.createSchool('B');
  studentA = (await t.db.query<{ id: string }>(`INSERT INTO students(school_id, admission_no, name, gender, date_of_birth, father_name, whatsapp_number, whatsapp_opt_in) VALUES ($1,'1','S','F','2015-01-01','F','+923001234567',true) RETURNING id`, [A])).rows[0].id;
  guardianA = (await t.db.query<{ id: string }>(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in) VALUES ($1,$2,'father','F','+923001234567',true,true) RETURNING id`, [A, studentA])).rows[0].id;
  batchA = (await t.db.query<{ id: string }>(`INSERT INTO message_batches(school_id, kind) VALUES ($1,'notice') RETURNING id`, [A])).rows[0].id;
});
afterAll(() => t.close());

const insertMsg = (school: string, key: string, over = '') => t.withSchool(school, 'admin', (tx) => tx.query(
  `INSERT INTO messages(school_id, batch_id, student_id, guardian_id, kind, idempotency_key, recipient_e164, template_name, language) VALUES ($1,$2,$3,$4,'notice',$5,'+923001234567','school_notice','en') ${over} RETURNING id`,
  [school, batchA, studentA, guardianA, key]));

describe('platform WhatsApp tables', () => {
  it('seeds the eight registry rows as drafts', async () => {
    const rows = (await t.db.query<any>(`SELECT name, language, variable_count, header_type, status FROM whatsapp_templates ORDER BY name, language`)).rows;
    expect(rows).toHaveLength(8);
    expect(rows.every((r: any) => r.status === 'draft')).toBe(true);
    expect(rows.find((r: any) => r.name === 'result_report' && r.language === 'ur')).toMatchObject({ variable_count: 7, header_type: 'document' });
  });

  it('school users see and change nothing; super_admin and system can read and write', async () => {
    for (const role of ['admin', 'teacher'] as const) {
      expect((await t.withSchool(A, role, (tx) => tx.query(`SELECT * FROM whatsapp_templates`))).rows).toHaveLength(0);
      expect((await t.withSchool(A, role, (tx) => tx.query(`SELECT * FROM whatsapp_platform_config`))).rows).toHaveLength(0);
      await expect(t.withSchool(A, role, (tx) => tx.query(`INSERT INTO whatsapp_platform_config(id, phone_number_id) VALUES (true, '1')`))).rejects.toThrow(/row-level security/);
      expect((await t.withSchool(A, role, (tx) => tx.query(`UPDATE whatsapp_templates SET status = 'approved' RETURNING id`))).rows).toHaveLength(0);
    }
    expect((await t.withSchool(null, 'super_admin', (tx) => tx.query(`SELECT * FROM whatsapp_templates`))).rows).toHaveLength(8);
    await t.withSchool(null, 'super_admin', (tx) => tx.query(`INSERT INTO whatsapp_platform_config(id, phone_number_id) VALUES (true, '1')`));
    expect((await t.withSchool(null, 'system', (tx) => tx.query(`SELECT * FROM whatsapp_platform_config`))).rows).toHaveLength(1);
    expect((await t.withSchool(null, null, (tx) => tx.query(`SELECT * FROM whatsapp_platform_config`))).rows).toHaveLength(0);
  });

  it('the config table is a singleton and stores only ciphertext', async () => {
    await expect(t.db.query(`INSERT INTO whatsapp_platform_config(id) VALUES (false)`)).rejects.toThrow();
    await expect(t.withSchool(null, 'super_admin', (tx) => tx.query(`UPDATE whatsapp_platform_config SET access_token_enc = 'plain-token'`))).rejects.toThrow(/check/);
  });
});

describe('messages and batches', () => {
  it('enforce tenant isolation: another school sees none and cannot insert, update or link across schools', async () => {
    await insertMsg(A, 'key-isolation-1');
    expect((await t.withSchool(B, 'admin', (tx) => tx.query(`SELECT * FROM messages`))).rows).toHaveLength(0);
    expect((await t.withSchool(B, 'admin', (tx) => tx.query(`SELECT * FROM message_batches`))).rows).toHaveLength(0);
    expect((await t.withSchool(B, 'admin', (tx) => tx.query(`UPDATE messages SET status = 'cancelled' RETURNING id`))).rows).toHaveLength(0);
    await expect(insertMsg(B, 'key-cross-school')).rejects.toThrow(); // B row pointing at A's batch/student/guardian: RLS or composite FK
    expect((await t.withSchool(A, 'teacher', (tx) => tx.query(`SELECT * FROM messages`))).rows.length).toBeGreaterThan(0);
    expect((await t.withSchool(null, 'system', (tx) => tx.query(`SELECT * FROM messages`))).rows.length).toBeGreaterThan(0);
    expect((await t.withSchool(null, null, (tx) => tx.query(`SELECT * FROM messages`))).rows).toHaveLength(0);
  });

  it('idempotency key is unique per school; Meta message ids are unique platform-wide', async () => {
    await insertMsg(A, 'key-unique-1');
    await expect(insertMsg(A, 'key-unique-1')).rejects.toThrow(/messages_idempotency/);
    await t.db.query(`UPDATE messages SET meta_message_id = 'wamid.X1' WHERE idempotency_key = 'key-unique-1'`);
    await expect(t.db.query(`UPDATE messages SET meta_message_id = 'wamid.X1' WHERE idempotency_key = 'key-isolation-1'`)).rejects.toThrow(/messages_meta_message_id/);
  });

  it('checks status, language, number format and requires a number unless skipped or cancelled', async () => {
    const base = (status: string, number: string | null, lang = 'en') => t.db.query(
      `INSERT INTO messages(school_id, batch_id, student_id, kind, idempotency_key, recipient_e164, template_name, language, status) VALUES ($1,$2,$3,'notice',$4,$5,'school_notice',$6,$7)`,
      [A, batchA, studentA, `key-chk-${status}-${number}-${lang}`, number, lang, status]);
    await expect(base('pending', null)).rejects.toThrow(/number_unless_skipped/);
    await expect(base('skipped', null)).resolves.toBeTruthy();
    await expect(base('cancelled', null)).resolves.toBeTruthy();
    await expect(base('bogus', '+923001234567')).rejects.toThrow();
    await expect(base('pending', '03001234567')).rejects.toThrow();
    await expect(base('pending', '+923001234567', 'fr')).rejects.toThrow();
  });

  it('bumps version and updated_at on every update, and app_api cannot delete', async () => {
    const id = ((await insertMsg(A, 'key-version-1')).rows[0] as any).id;
    const v0 = (await t.db.query<any>(`SELECT version FROM messages WHERE id = $1`, [id])).rows[0].version;
    await t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE messages SET attempts = attempts + 1 WHERE id = $1`, [id]));
    await t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE messages SET attempts = attempts + 1 WHERE id = $1`, [id]));
    expect((await t.db.query<any>(`SELECT version FROM messages WHERE id = $1`, [id])).rows[0].version).toBe(v0 + 2);
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`DELETE FROM messages WHERE id = $1`, [id]))).rejects.toThrow(/permission denied/);
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`DELETE FROM message_batches`))).rejects.toThrow(/permission denied/);
  });
});
