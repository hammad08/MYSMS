import request from 'supertest';
import { signTestToken } from '../../auth/testing/tokens';
import type { SeededSchool } from '../../common/testing/fixtures';
import type { TestApp } from '../../common/testing/test-app';

export type Who = 'admin' | 'teacher' | 'english';
export interface ApiFixture { school: SeededSchool; englishTeacherUserId: string }

/** Tiny supertest wrapper: api(t, school, englishTeacherUserId).get('admin', '/exams/terms?...'). */
export function mkApi(t: TestApp, fx: () => ApiFixture) {
  const auth = async (who: Who) => {
    const { school, englishTeacherUserId } = fx();
    const sub = who === 'admin' ? school.adminUserId : who === 'teacher' ? school.teacherUserId : englishTeacherUserId;
    return `Bearer ${await signTestToken({ sub, role: who === 'admin' ? 'admin' : 'teacher', schoolId: school.schoolId, email: `${who}@x.test` })}`;
  };
  const authFor = async (s: SeededSchool, role: 'admin' | 'teacher') => `Bearer ${await signTestToken({ sub: role === 'admin' ? s.adminUserId : s.teacherUserId, role, schoolId: s.schoolId })}`;
  return {
    get: async (who: Who, url: string) => request(t.http).get(`/api/v1${url}`).set('Authorization', await auth(who)),
    post: async (who: Who, url: string, body?: object) => request(t.http).post(`/api/v1${url}`).set('Authorization', await auth(who)).send(body),
    put: async (who: Who, url: string, body?: object) => request(t.http).put(`/api/v1${url}`).set('Authorization', await auth(who)).send(body),
    patch: async (who: Who, url: string, body?: object) => request(t.http).patch(`/api/v1${url}`).set('Authorization', await auth(who)).send(body),
    as: async (s: SeededSchool, role: 'admin' | 'teacher', method: 'get' | 'post' | 'put' | 'patch', url: string, body?: object) => request(t.http)[method](`/api/v1${url}`).set('Authorization', await authFor(s, role)).send(body),
  };
}
