// Discussions (课程讨论) and answered questions (课程答疑).

import type { Session } from './request.ts';
import type { CourseTypeOptions, Discussion, DiscussionBase, Question } from './types.ts';
import { CourseType, FailReason } from './types.ts';
import * as URLS from './urls.ts';
import { decodeBase64, decodeHTML, favoriteFields, expectSuccess, toRequiredServerTime, toText } from './utils.ts';

export async function getDiscussionList(
  s: Session,
  courseID: string,
  { courseType = CourseType.STUDENT }: CourseTypeOptions = {},
): Promise<Discussion[]> {
  const json = await s.fetchJsonWithToken(URLS.LEARN_DISCUSSION_LIST(courseID, courseType));
  expectSuccess(json, FailReason.INVALID_RESPONSE);

  const result = (json.object?.resultsList ?? []) as any[];

  return result.map(
    (d) =>
      ({
        ...parseDiscussionBase(d),
        boardId: d.bqid,
        url: URLS.LEARN_DISCUSSION_DETAIL(d.wlkcid, d.bqid, d.id, courseType),
      }) satisfies Discussion,
  );
}

export async function getAnsweredQuestionList(
  s: Session,
  courseID: string,
  { courseType = CourseType.STUDENT }: CourseTypeOptions = {},
): Promise<Question[]> {
  const json = await s.fetchJsonWithToken(URLS.LEARN_QUESTION_LIST_ANSWERED(courseID, courseType));
  expectSuccess(json, FailReason.INVALID_RESPONSE);

  const result = (json.object?.resultsList ?? []) as any[];

  return result.map(
    (q) =>
      ({
        ...parseDiscussionBase(q),
        question: decodeBase64(q.wtnr),
        url: URLS.LEARN_QUESTION_DETAIL(q.wlkcid, q.id, courseType),
      }) satisfies Question,
  );
}

function parseDiscussionBase(d: any): DiscussionBase {
  return {
    id: d.id,
    title: decodeHTML(d.bt),
    publisherName: toText(d.fbrxm),
    publishTime: toRequiredServerTime(d.fbsj),
    lastReplyTime: toRequiredServerTime(d.zhhfsj),
    lastReplierName: toText(d.zhhfrxm),
    visitCount: d.djs ?? 0, // teacher cannot fetch this
    replyCount: d.hfcs,
    ...favoriteFields(d),
  };
}
