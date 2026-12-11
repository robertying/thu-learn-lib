import * as auth from './auth.ts';
import * as calendar from './calendar.ts';
import * as courses from './courses.ts';
import * as discussions from './discussions.ts';
import * as favorites from './favorites.ts';
import * as files from './files.ts';
import * as homework from './homework.ts';
import * as notices from './notices.ts';
import * as questionnaires from './questionnaires.ts';
import { Session, discard } from './request.ts';
import type {
  ApiError,
  DownloadResponse,
  DownloadTransport,
  Credential,
  CalendarOptions,
  CalendarResult,
  CommentItem,
  ContentType,
  CourseTypeOptions,
  CourseFile,
  CourseInfo,
  CourseListOptions,
  CourseNotification,
  Discussion,
  ExcellentHomework,
  FavoriteItem,
  FavoriteListOptions,
  FileCategory,
  HelperConfig,
  Homework,
  HomeworkDetail,
  HomeworkListOptions,
  HomeworkSubmitOptions,
  HomeworkTA,
  Language,
  NotificationListOptions,
  Question,
  Questionnaire,
  QuestionnaireDetail,
  FileListOptions,
  QuestionnaireListOptions,
  RemoteFile,
  SemesterInfo,
  TeacherHomeworkListOptions,
  UserInfo,
} from './types.ts';
import { CourseType, FailReason } from './types.ts';
import { apiError, parsed } from './utils.ts';
import * as URLS from './urls.ts';
import * as user from './user.ts';

export { addCSRFTokenToUrl, isConnectionError, isRefusedLogin, sendDownload } from './request.ts';
export { homeworkContentHtml } from './homework.ts';
export { CLASS_PERIOD_TIMES, parseCourseMeeting, parseWeeks, semesterWeek } from './timetable.ts';
export * from './types.ts';
// for an app that signs in with a browser of its own: where the login starts, and where it has succeeded
export { ID_LOGIN as SSO_LOGIN_URL, LEARN_ROAMING_ENTRY as ROAMING_ENTRY_URL } from './urls.ts';

/** the main helper class */
export class Learn2018Helper {
  readonly #session: Session;

  /** see `HelperConfig`: in Node, spread `cookieJarConfig()` from `@robertying/thu-learn-lib/cookies` into it */
  constructor(config?: HelperConfig) {
    this.#session = new Session(config, () => auth.loginWithProvider(this.#session));
  }

  /** whether preview URLs open the first page only (`HelperConfig.previewFirstPage`) */
  public get previewFirstPage(): boolean {
    return this.#session.previewFirstPage;
  }

  public set previewFirstPage(value: boolean) {
    this.#session.previewFirstPage = value;
  }

  /** fetch CSRF token from helper (invalid after login / re-login), might be '' if not logged in */
  public getCSRFToken(): string {
    return this.#session.csrfToken;
  }

  /** manually set CSRF token (useful when you want to reuse previous token) */
  public setCSRFToken(csrfToken: string): void {
    this.#session.csrfToken = csrfToken;
  }

  /**
   * Login is necessary if you do not provide a `CredentialProvider`.
   * Without a credential it uses the provider, and concurrent calls share one SSO login; a credential without a
   * username, a password and a fingerprint rejects with `NO_CREDENTIAL`. Logins never overlap: one with a credential
   * waits for a login in progress, and requests that find the session expired meanwhile wait for it.
   */
  public async login(credential?: Credential): Promise<void> {
    if (credential === undefined) return parsed(this.#session.relogin());
    if (!auth.isComplete(credential)) throw apiError(FailReason.NO_CREDENTIAL);
    return parsed(this.#session.runLogin(() => auth.login(this.#session, credential)));
  }

  /**
   * Make sure the session is usable without a full SSO login when possible: with a CSRF token (from an earlier login
   * or `setCSRFToken`), make one cheap request and log in again only if the session has expired; without one, log in.
   * Use it when resuming an app instead of `login()`.
   */
  public async ensureSession(): Promise<void> {
    return parsed(this.#session.ensureSession(URLS.LEARN_CURRENT_SEMESTER));
  }

  /**
   * Download a Web Learning file (a `downloadUrl`) with another client, e.g. one that writes it to disk:
   * `transport` sends the request it is given and reports the answer. The helper does the rest, as for its own
   * requests: it calls the website's check before a course file (which, with the whole download, marks the file seen),
   * logs in first without a session, adds the CSRF token (and `HelperConfig.cookieHeader`'s cookies), and when the
   * answer is an expired session's (a 403, the login page, or a tiny script redirect), logs in again and sends it once
   * more. It rejects with `NETWORK_ERROR` when the transport got no answer, `UNEXPECTED_STATUS` for a status other than
   * 2xx, `NOT_LOGGED_IN` when the new session is turned away too, and throws a `TypeError` for a URL off Web Learning.
   */
  public async download<T extends DownloadResponse>(url: string, transport: DownloadTransport<T>): Promise<T> {
    URLS.assertLearnUrl(url);
    const check = files.downloadCheckUrl(url);
    if (check) {
      // The download doesn't need the check to succeed, so only the check's own error status is ignored. Anything
      // else (no connection, a failed or refused login, a session that stays expired) would fail the download the
      // same way, after another login attempt.
      await this.#session.fetchWithToken(check).then(discard, (err: unknown) => {
        if ((err as ApiError | undefined)?.reason !== FailReason.UNEXPECTED_STATUS) throw err;
      });
    }
    return parsed(this.#session.download(url, transport));
  }

  /**
   * Log out of Web Learning. The CSRF token is cleared first, so the next request logs in again, also when the logout
   * fails.
   */
  public async logout(): Promise<void> {
    return parsed(auth.logout(this.#session));
  }

  /** Get the user's name and department from the homepage (one request). */
  public async getUserInfo(options?: CourseTypeOptions): Promise<UserInfo> {
    return parsed(user.getUserInfo(this.#session, options));
  }

  /**
   * Get calendar items during the specified period (in yyyymmdd format, both inclusive).
   * Ranges longer than 28 days are fetched in windows and merged; windows that still fail are listed in `failedRanges`
   * (a timed-out window is not retried). Rejects when every window fails (usually with `FailReason.INVALID_RESPONSE`),
   * with `FailReason.ERROR_REGISTRAR_AUTH` when signing in to the registrar fails, or with a `RangeError` for a date
   * that is not a valid yyyymmdd. With a `CredentialProvider`, a sign-in that id.tsinghua.edu.cn turns down (its session
   * from the last login expired) logs in again and is tried once more.
   */
  public async getCalendar(startDate: string, endDate: string, options?: CalendarOptions): Promise<CalendarResult> {
    return parsed(calendar.getCalendar(this.#session, startDate, endDate, options));
  }

  public async getSemesterIdList(): Promise<string[]> {
    return parsed(courses.getSemesterIdList(this.#session));
  }

  public async getCurrentSemester(): Promise<SemesterInfo> {
    return parsed(courses.getCurrentSemester(this.#session));
  }

  /**
   * Get all courses in the specified semester.
   * `timeAndLocation` is only fetched (one request per course) with `options.timeAndLocation`, and left out for a
   * course whose request failed.
   */
  public async getCourseList(semesterID: string, options?: CourseListOptions): Promise<CourseInfo[]> {
    return parsed(courses.getCourseList(this.#session, semesterID, options));
  }

  /** Get the time and location of one course. */
  public async getCourseTimeAndLocation(courseID: string): Promise<string[]> {
    return parsed(courses.getCourseTimeAndLocation(this.#session, courseID));
  }

  /**
   * Get all notifications （课程公告） of the specified course.
   * Attachments are only fetched (one request per notice) for the notices `options.attachments` selects;
   * use `getNotificationAttachment` for the others. A notice whose attachment request fails on its own comes without
   * it, with `detailError` (see `DetailFailure`).
   */
  public async getNotificationList(courseID: string, options?: NotificationListOptions): Promise<CourseNotification[]> {
    return parsed(notices.getNotificationList(this.#session, courseID, options));
  }

  /**
   * Get the attachment of a notice (one request), `undefined` if it has none. Rejects with a `TypeError` for a `url`
   * off Web Learning.
   */
  public async getNotificationAttachment(
    notification: Pick<CourseNotification, 'url' | 'attachmentName'>,
    options?: CourseTypeOptions,
  ): Promise<RemoteFile | undefined> {
    URLS.assertLearnUrl(notification.url);
    return parsed(notices.getNotificationAttachment(this.#session, notification, options));
  }

  /**
   * Mark a notice read on the server (one request), as opening it on the website does. Rejects with
   * `UNEXPECTED_STATUS` when the server can't show it, and with a `TypeError` for a `url` off Web Learning.
   */
  public async markNotificationRead(notification: Pick<CourseNotification, 'url'>): Promise<void> {
    URLS.assertLearnUrl(notification.url);
    return parsed(notices.markNotificationRead(this.#session, notification));
  }

  /**
   * Get all files （课程文件） of the specified course. With `options.favorites` (student only), `isFavorite` is filled from
   * the course's file favorites, one more request sent in parallel; the list rejects if it fails.
   */
  public async getFileList(courseID: string, options?: FileListOptions): Promise<CourseFile[]> {
    return parsed(files.getFileList(this.#session, courseID, options));
  }

  /** Get file categories of the specified course. */
  public async getFileCategoryList(courseID: string, options?: CourseTypeOptions): Promise<FileCategory[]> {
    return parsed(files.getFileCategoryList(this.#session, courseID, options));
  }

  /**
   * Get all files of the specified category of the specified course, without `category`. The student list has
   * `isFavorite` and `comment` but no `visitCount` or `downloadCount`.
   */
  public async getFileListByCategory(
    courseID: string,
    categoryId: string,
    options?: CourseTypeOptions,
  ): Promise<CourseFile[]> {
    return parsed(files.getFileListByCategory(this.#session, courseID, categoryId, options));
  }

  /**
   * Get all homeworks （课程作业） of the specified course, with the excellent homework list (without details).
   * Details (page + description, two requests per homework) are only fetched for the homework `options.details`
   * selects; use `getHomeworkDetail` for the others. A homework whose detail requests fail on their own comes without
   * the detail, with `detailError` (see `DetailFailure`).
   */
  public async getHomeworkList(courseID: string, options?: HomeworkListOptions): Promise<Homework[]>;
  public async getHomeworkList(courseID: string, options: TeacherHomeworkListOptions): Promise<HomeworkTA[]>;
  public async getHomeworkList(
    courseID: string,
    options?: HomeworkListOptions | TeacherHomeworkListOptions,
  ): Promise<Homework[] | HomeworkTA[]> {
    return options?.courseType === CourseType.TEACHER
      ? parsed(homework.getHomeworkList(this.#session, courseID, options))
      : parsed(homework.getHomeworkList(this.#session, courseID, options));
  }

  /**
   * Get the detail (page content, attachments and description) of one homework. Rejects with a `TypeError` for a `url`
   * off Web Learning.
   */
  public async getHomeworkDetail(item: Pick<Homework, 'url' | 'baseId'>): Promise<HomeworkDetail> {
    URLS.assertLearnUrl(item.url);
    return parsed(homework.getHomeworkDetail(this.#session, item));
  }

  /** Get the detail (page content, attachments and description) of one excellent homework; the same requests and URL check as `getHomeworkDetail`. */
  public async getExcellentHomeworkDetail(item: Pick<ExcellentHomework, 'url' | 'baseId'>): Promise<HomeworkDetail> {
    URLS.assertLearnUrl(item.url);
    return parsed(homework.getHomeworkDetail(this.#session, item));
  }

  /** Get all discussions （课程讨论） of the specified course. */
  public async getDiscussionList(courseID: string, options?: CourseTypeOptions): Promise<Discussion[]> {
    return parsed(discussions.getDiscussionList(this.#session, courseID, options));
  }

  /**
   * Get the answered questions （课程答疑） of the specified course.
   * The student version supports only answered questions, while the teacher version supports all questions.
   */
  public async getAnsweredQuestionList(courseID: string, options?: CourseTypeOptions): Promise<Question[]> {
    return parsed(discussions.getAnsweredQuestionList(this.#session, courseID, options));
  }

  /**
   * Get all questionnaires （课程问卷/QNR） of the specified course.
   * Questions (`detail`, one request per questionnaire) only for the questionnaires `options.details` selects;
   * use `getQuestionnaireDetail` for the others. A questionnaire whose questions request fails on its own comes
   * without them, with `detailError` (see `DetailFailure`).
   */
  public async getQuestionnaireList(courseID: string, options?: QuestionnaireListOptions): Promise<Questionnaire[]> {
    return parsed(questionnaires.getQuestionnaireList(this.#session, courseID, options));
  }

  /** Get the questions of one questionnaire (one request). */
  public async getQuestionnaireDetail(courseID: string, questionnaireID: string): Promise<QuestionnaireDetail[]> {
    return parsed(questionnaires.getQuestionnaireDetail(this.#session, courseID, questionnaireID));
  }

  /**
   * Add an item to favorites. (收藏)
   * `id` is the item's `id` (for a file, `CourseFile.id`, not `fileId`). Adding a favorite again keeps one; an id the
   * server doesn't know answers HTTP 500 (`UNEXPECTED_STATUS`).
   */
  public async addToFavorites(type: ContentType, id: string): Promise<void> {
    return parsed(favorites.addToFavorites(this.#session, type, id));
  }

  /**
   * Remove an item from favorites. (取消收藏)
   * Removing an item that isn't a favorite succeeds.
   */
  public async removeFromFavorites(id: string): Promise<void> {
    return parsed(favorites.removeFromFavorites(this.#session, id));
  }

  /**
   * Get favorites. (我的收藏)
   * With `options.courseID` or `options.type`, only the favorites of that course or type.
   */
  public async getFavorites(options?: FavoriteListOptions): Promise<FavoriteItem[]> {
    return parsed(favorites.getFavorites(this.#session, options));
  }

  /**
   * Pin a favorite item. (置顶)
   */
  public async pinFavoriteItem(id: string): Promise<void> {
    return parsed(favorites.pinFavoriteItem(this.#session, id));
  }

  /**
   * Unpin a favorite item. (取消置顶)
   */
  public async unpinFavoriteItem(id: string): Promise<void> {
    return parsed(favorites.unpinFavoriteItem(this.#session, id));
  }

  /**
   * Set a comment. (备注)
   * Set an empty string to remove the comment.
   */
  public async setComment(type: ContentType, id: string, content: string): Promise<void> {
    return parsed(favorites.setComment(this.#session, type, id, content));
  }

  /**
   * Get comments. (我的备注)
   * With `options.courseID` or `options.type`, only the comments of that course or type.
   */
  public async getComments(options?: FavoriteListOptions): Promise<CommentItem[]> {
    return parsed(favorites.getComments(this.#session, options));
  }

  public async sortCourses(courseIDs: string[]): Promise<void> {
    return parsed(courses.sortCourses(this.#session, courseIDs));
  }

  /**
   * Submit homework `id` (`Homework.id`), the way the website's submit page does; see `HomeworkSubmitOptions`. In
   * React Native, pass the attachment's `content` as `{ uri, type }`. `onProgress` reports the upload's progress where
   * `XMLHttpRequest` exists. Like every request, an expired session logs in again and the submission is sent once more.
   */
  public async submitHomework(id: string, options?: HomeworkSubmitOptions): Promise<void> {
    return parsed(homework.submitHomework(this.#session, id, options));
  }

  public async setLanguage(lang: Language): Promise<void> {
    return parsed(user.setLanguage(this.#session, lang));
  }

  public getCurrentLanguage(): Language {
    return this.#session.lang;
  }
}
