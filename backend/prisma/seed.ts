import { PrismaClient, Role } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (min 12 chars) must be set');
  }

  // Roles are an enum (admin, teacher, gate); the admin user is the only account seeded.
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      name: 'System Admin',
      email,
      password_hash: await argon2.hash(password, { type: argon2.argon2id }),
      role: Role.admin,
    },
  });

  const session = await prisma.academicSession.upsert({
    where: { name: '2026-27' },
    update: {},
    create: {
      name: '2026-27',
      start_date: new Date('2026-04-01'),
      end_date: new Date('2027-03-31'),
      is_current: true,
    },
  });

  for (const n of [1, 2, 3]) {
    await prisma.term.upsert({
      where: { session_id_number: { session_id: session.id, number: n } },
      update: {},
      create: { session_id: session.id, number: n, name: `Term ${n}` },
    });
  }

  const cls = await prisma.class.upsert({
    where: { name: 'Class 5' },
    update: {},
    create: { name: 'Class 5', level_order: 5 },
  });
  for (const name of ['A', 'B']) {
    await prisma.section.upsert({
      where: { class_id_name: { class_id: cls.id, name } },
      update: {},
      create: { class_id: cls.id, name },
    });
  }

  for (const [code, name] of [['ENG', 'English'], ['MAT', 'Mathematics'], ['SCI', 'Science']]) {
    const subject = await prisma.subject.upsert({
      where: { code },
      update: {},
      create: { code, name },
    });
    await prisma.classSubject.upsert({
      where: {
        session_id_class_id_subject_id: {
          session_id: session.id,
          class_id: cls.id,
          subject_id: subject.id,
        },
      },
      update: {},
      create: { session_id: session.id, class_id: cls.id, subject_id: subject.id },
    });
  }

  const hasScale = await prisma.gradingScale.findFirst({ where: { session_id: session.id } });
  if (!hasScale) {
    await prisma.gradingScale.create({
      data: {
        session_id: session.id,
        name: 'Default',
        is_active: true,
        bands: {
          create: [
            { grade: 'A+', min_percent: 90, max_percent: 100, remark: 'Outstanding' },
            { grade: 'A', min_percent: 80, max_percent: 89.99, remark: 'Excellent' },
            { grade: 'B', min_percent: 70, max_percent: 79.99, remark: 'Very good' },
            { grade: 'C', min_percent: 60, max_percent: 69.99, remark: 'Good' },
            { grade: 'D', min_percent: 50, max_percent: 59.99, remark: 'Satisfactory' },
            { grade: 'E', min_percent: 33, max_percent: 49.99, remark: 'Needs work' },
            { grade: 'F', min_percent: 0, max_percent: 32.99, remark: 'Fail', is_fail: true },
          ],
        },
      },
    });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
