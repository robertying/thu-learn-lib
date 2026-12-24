# thu-learn-lib

[![CI](https://github.com/robertying/thu-learn-lib/actions/workflows/ci.yml/badge.svg)](https://github.com/robertying/thu-learn-lib/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@robertying/thu-learn-lib)](https://www.npmjs.com/package/@robertying/thu-learn-lib)

A TypeScript client for [Web Learning of Tsinghua University](https://learn.tsinghua.edu.cn) (网络学堂) and the registrar's course calendar.

This is [robertying](https://github.com/robertying)'s fork of [Harry-Chen/thu-learn-lib](https://github.com/Harry-Chen/thu-learn-lib), maintained for [learnX](https://github.com/robertying/learnX) and published as `@robertying/thu-learn-lib`.

This project is licensed under the MIT License. See [CHANGELOG.md](CHANGELOG.md) for release notes and [CONTRIBUTING.md](CONTRIBUTING.md) for development, testing and releasing.

## Compatibility

The library is ESM-only and sends requests with the global `fetch`, or the one you pass in `HelperConfig`. That `fetch` must keep cookies:

- React Native's does. Pass `clearLoginCookies` too, which forgets the id.tsinghua.edu.cn cookies in the system's store before each SSO login (see below).
- Node's doesn't: spread `cookieJarConfig()` from `@robertying/thu-learn-lib/cookies` into the config. It gives a `fetch` with a [tough-cookie](https://github.com/salesforce/tough-cookie) jar ([fetch-cookie](https://github.com/valeriangalliat/fetch-cookie)) and its `clearLoginCookies`. It's a separate entry point, so React Native apps don't bundle either package.

Browsers block these cross-origin requests (CORS), so run the library in Node.js or React Native.

Logging in needs the global `crypto.getRandomValues` to encrypt the password. Node has it; in React Native, set it up before the first login, such as from [expo-crypto](https://docs.expo.dev/versions/latest/sdk/crypto/) or [react-native-get-random-values](https://github.com/LinusU/react-native-get-random-values).

## Installation

```bash
pnpm add @robertying/thu-learn-lib
```

## Usage

### Logging in

```typescript
import { Learn2018Helper } from '@robertying/thu-learn-lib';
import { cookieJarConfig } from '@robertying/thu-learn-lib/cookies'; // Node only

// There are three ways of logging in:

// 1. pass a cookie jar that already has the session's cookies (see `tough-cookie`)
const helper = new Learn2018Helper(cookieJarConfig(cookieJar));
// 2. start with a new cookie jar, and call login with your credentials
const helper = new Learn2018Helper(cookieJarConfig());
// 3. pass a CredentialProvider function, which can be async
const helper = new Learn2018Helper({
  ...cookieJarConfig(),
  provider: () => ({ username, password, fingerPrint }),
});

// In React Native, pass `fetch` (or nothing) and a `clearLoginCookies` that empties the
// id.tsinghua.edu.cn cookies in the system's store; it runs before every SSO login, also the
// ones the helper starts by itself for an expired session.

// `fingerPrint` (and optionally `fingerGenPrint`, `fingerGenPrint3`) is the device fingerprint that
// id.tsinghua.edu.cn asks for; login fails with `NO_CREDENTIAL` without it.

// With the first two methods the session may time out. With a CredentialProvider the library logs in
// again and retries once when a request finds the session expired, so we strongly recommend it.

// Without a CredentialProvider you must log in yourself. With one, the first request logs in.
try {
  await helper.login({ username, password, fingerPrint });
} catch (e) {
  // e is an ApiError: check e.reason (a FailReason) and e.extra
}

// When resuming with a saved CSRF token and cookie jar, ensureSession logs in again only if the
// session has expired.
helper.setCSRFToken(savedToken);
await helper.ensureSession();

// To download files, use `download` (below), which handles the session like every other request.

// Log out if you want; the CSRF token is forgotten, but the cookie jar isn't cleared.
await helper.logout();
```

`HelperConfig` also takes `maxConcurrentRequests` (default 6) and `requestTimeout` (milliseconds, default 60000).

### Courses and content

The library supports both the student and the teacher (or TA) views of Web Learning. **Every API uses the student view by default.** The following APIs take an optional `courseType` in their options; pass `{ courseType: CourseType.TEACHER }` for the teacher view. **Use it for a course you teach or TA**, since the student view returns nothing for it.

`Learn2018Helper` has no account-wide course type, because one account can be both a student and a teacher of the same course, and each `CourseType` gives different results.

- `getCourseList(semesterID, { courseType, lang, timeAndLocation })`
- `getNotificationList(courseID, { courseType, attachments })`, `getHomeworkList(courseID, { courseType, details })`
- `getFileList(courseID, { courseType, favorites })` (`favorites: true` also fills `isFavorite`, with one more request; or pass the file favorites you already have, from one `getFavorites` for every course, to fill it with none)
- `getFileCategoryList/getDiscussionList/getAnsweredQuestionList(courseID, { courseType })`, `getFileListByCategory(courseID, categoryID, { courseType })`
- `getNotificationAttachment(notification, { courseType })`, `getUserInfo({ courseType })`

Note that the teacher view hasn't been checked against the real server, and its homework support is **incomplete**.

```typescript
// get the ids of all semesters the current account can access
const semesters = await helper.getSemesterIdList();

// get the current semester
const semester = await helper.getCurrentSemester();

// get courses of this semester
const courses = await helper.getCourseList(semester.id);
const course = courses[0];

// get the course's content
const discussions = await helper.getDiscussionList(course.id);
const notifications = await helper.getNotificationList(course.id);
const files = await helper.getFileList(course.id);
const homework = await helper.getHomeworkList(course.id);
const questions = await helper.getAnsweredQuestionList(course.id);
// a questionnaire's questions are fetched (one request each) only with { details: 'all' } or a predicate
const questionnaires = await helper.getQuestionnaireList(course.id);
```

Every time field is a `ServerTime`: an ISO 8601 string in Beijing time with its offset (`2026-11-07T18:28:00+08:00`), which `new Date()` reads as the right moment in any time zone.

The lists give `CourseNotification`, `CourseFile`, `Homework`, `Discussion`, `Question` and `Questionnaire` items. A type for an item without its on-demand detail ends in `Base` (`HomeworkBase`, `CourseNotificationBase`), and the detail alone in `Detail` (`HomeworkDetail`).

### Details on demand

Details cost extra requests per item, so they are opt-in; fetch the rest on demand.

```typescript
const withDetails = await helper.getHomeworkList(course.id, { details: (h) => !h.submitted });
const detail = await helper.getHomeworkDetail(homework[0]);
const attachment = await helper.getNotificationAttachment(notifications[0]);
```

### Calendar

```typescript
import { ApiError } from '@robertying/thu-learn-lib';

// get the course calendar for a period (yyyymmdd, inclusive)
// ranges over 28 days are fetched in windows; windows that still fail are in failedRanges
try {
  const { events, failedRanges } = await helper.getCalendar('20260914', '20261115', { graduate: false });
} catch (e) {
  // every window failed, or signing in to the registrar failed
  const error = e as ApiError;
  // check error.reason and error.extra for details
}
```

Off campus the registrar is reached through WebVPN, which reuses the id.tsinghua.edu.cn session of the last `login`. When that session has expired (e.g. in a session resumed from saved cookies), a helper with a `CredentialProvider` logs in again and tries once more.

### Timetable

The registrar's calendar knows about holidays and moved classes, but it fails now and then. A timetable can also be worked out from each course's time and location (`getCourseList(semesterID, { timeAndLocation: true })`) and the term's first day:

```typescript
import { CLASS_PERIOD_TIMES, parseCourseMeeting, semesterWeek } from '@robertying/thu-learn-lib';

// '星期六第1节(9,11周)，六教6A414' (or 'Section 1 of Sat (Week 9,11 ), 六教6A414' in English)
const meeting = parseCourseMeeting(course.timeAndLocation[0]);
// { weekday: 6, period: 1, weeks: [9, 11], location: '六教6A414' }; weeks is null for every week
const [start, end] = CLASS_PERIOD_TIMES[meeting.period]; // Beijing time, ['08:00', '09:35']

// the teaching week of a Beijing date; week 1 starts on the Monday after a weekend first day
const week = semesterWeek(semester.startDate, '2026-11-04');
```

### Submitting homework

```typescript
import { homeworkContentHtml } from '@robertying/thu-learn-lib';

// the answer is HTML and replaces the submitted one; pass the submitted HTML to only change the attachment
await helper.submitHomework(homework.id, {
  content: homeworkContentHtml('my answer'),
  attachment: { filename: 'answer.pdf', content: blob }, // in React Native, content is { uri, type }
});
```

Pass `onProgress` to see the upload's progress (0 to 1): the helper then sends the upload with `XMLHttpRequest`, which React Native has (`fetch` can't report it). Node has none, so there the upload goes through `fetch` and `onProgress` isn't called. Like every request, a submission that finds the session expired logs in again and is sent once more.

```typescript
await helper.submitHomework(homework.id, { content, attachment, onProgress: (p) => setProgress(p) });
```

### Downloading files

To save a file with another client (one that writes it to disk, for example), give `download` the file's `downloadUrl` and a transport that sends the request it is handed. The helper does the session work, as for its own requests: it calls the website's check before a course file, which with the whole download marks the file seen; logs in first without a session; adds the CSRF token; and when the answer is an expired session's (a 403, the login page, or a tiny script redirect), logs in again and sends it once more. A transport that doesn't share `fetch`'s cookies gets them from `HelperConfig.cookieHeader`.

```typescript
const saved = await helper.download(file.downloadUrl, async ({ url, headers }) => {
  const path = await saveToDisk(url, headers); // throws when no answer comes
  return { status: 200, size: sizeOf(path), text: () => readText(path), discard: () => remove(path), path };
});
```

### Errors

Rejected promises carry an `ApiError`: `reason` is a `FailReason` and `extra` holds what the server answered, when there is something useful. For example, a wrong password rejects with `BAD_CREDENTIAL`, a device fingerprint id.tsinghua.edu.cn no longer trusts (it asks for a second factor) with `DEVICE_NOT_TRUSTED` (`isRefusedLogin(e)` is true for both), a page from id.tsinghua.edu.cn that is none of the answers the library knows with `UNEXPECTED_ID_RESPONSE` (what the server made of the password is unknown, so don't keep sending it), an expired session without a `CredentialProvider` with `NOT_LOGGED_IN`, a request that gets no answer (offline, DNS or TLS failure) with `NETWORK_ERROR`, and a slow request with `REQUEST_TIMEOUT`; `isConnectionError(e)` is true for the last two, also for a login. See `src/types.ts` for every reason and the other type definitions.

An app that also lets the user sign in with a browser of its own can open `SSO_LOGIN_URL`, the login form the library posts to, and take the login as done when the browser reaches `ROAMING_ENTRY_URL`.

## Projects using this library

- [robertying/learnX](https://github.com/robertying/learnX)
