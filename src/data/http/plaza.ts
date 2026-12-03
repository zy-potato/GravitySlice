import type {
  CommentPage,
  CommentView,
  CreateCommentInput,
  CreatePostInput,
  DataApi,
  EditPostInput,
  PageOptions,
  PostFeedbackReason,
  PostMarkKind,
  PostPage,
  PostQuery,
  PostView,
  PrivacySettings,
  PrivacySettingsPatch,
  ReplyPage,
} from '../constants'
import { seg, type HttpRequester } from './client'

export type PlazaDomainMethods = Pick<
  DataApi,
  | 'createPost'
  | 'listPosts'
  | 'getPost'
  | 'deletePost'
  | 'setPostLike'
  | 'setPostFavorite'
  | 'listMarkedPosts'
  | 'createComment'
  | 'deleteComment'
  | 'listComments'
  | 'listReplies'
  | 'setCommentLike'
  | 'editPost'
  | 'recordPostView'
  | 'submitPostFeedback'
  | 'getPrivacySettings'
  | 'setPrivacySettings'
>

function appendQuery(params: URLSearchParams, key: string, value: string | number | null | undefined): void {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

export function createPlazaHttpMethods(req: HttpRequester): PlazaDomainMethods {
  const { call } = req

  return {
    createPost: (visitorId, input: CreatePostInput) =>
      call<PostView>('POST', '/posts', { body: { ...input, visitorId } }),

    listPosts: (viewerId, query: PostQuery = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'tab', query.tab)
      appendQuery(qs, 'cityId', query.cityId)
      appendQuery(qs, 'slice', query.slice)
      appendQuery(qs, 'category', query.category)
      appendQuery(qs, 'tag', query.tag)
      appendQuery(qs, 'sort', query.sort)
      appendQuery(qs, 'cursor', query.cursor)
      appendQuery(qs, 'limit', query.limit)
      return call<PostPage>('GET', `/posts?${qs.toString()}`)
    },

    getPost: async (viewerId, postId) =>
      viewerId && postId
        ? call<PostView | null>('GET', `/posts/${seg(postId)}?visitorId=${seg(viewerId)}`, { nullOn404: true })
        : null,

    deletePost: (visitorId, postId) =>
      call<undefined>('DELETE', `/posts/${seg(postId)}?visitorId=${seg(visitorId)}`, { empty: true }),

    setPostLike: (visitorId, postId, on) =>
      call<PostView>('PUT', `/posts/${seg(postId)}/like`, { body: { visitorId, on } }),

    setPostFavorite: (visitorId, postId, on) =>
      call<PostView>('PUT', `/posts/${seg(postId)}/favorite`, { body: { visitorId, on } }),

    listMarkedPosts: (visitorId, kind: PostMarkKind) =>
      call<{ items: PostView[] }>('GET', `/posts/marked?visitorId=${seg(visitorId)}&kind=${seg(kind)}`).then(
        (r) => r.items,
      ),

    createComment: (visitorId, input: CreateCommentInput) =>
      call<CommentView>('POST', `/posts/${seg(input.postId)}/comments`, {
        body: {
          visitorId,
          text: input.text,
          ...(input.replyToId !== undefined ? { replyToId: input.replyToId } : {}),
          ...(input.mentionIds !== undefined ? { mentionIds: input.mentionIds } : {}),
        },
      }),

    deleteComment: (visitorId, commentId) =>
      call<undefined>('DELETE', `/comments/${seg(commentId)}?visitorId=${seg(visitorId)}`, { empty: true }),

    listComments: (visitorId, postId, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', visitorId)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<CommentPage>('GET', `/posts/${seg(postId)}/comments?${qs.toString()}`)
    },

    listReplies: (visitorId, commentId, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', visitorId)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<ReplyPage>('GET', `/comments/${seg(commentId)}/replies?${qs.toString()}`)
    },

    setCommentLike: (visitorId, commentId, on) =>
      call<CommentView>('PUT', `/comments/${seg(commentId)}/like`, { body: { visitorId, on } }),

    editPost: (viewerId, postId, patch: EditPostInput) =>
      call<PostView>('PATCH', `/posts/${seg(postId)}`, { body: { ...patch, visitorId: viewerId } }),

    recordPostView: (viewerId, postId) =>
      call<undefined>('POST', `/posts/${seg(postId)}/view`, { body: { visitorId: viewerId }, empty: true }),

    submitPostFeedback: (visitorId, postId, reason: PostFeedbackReason) =>
      call<undefined>('POST', `/posts/${seg(postId)}/feedback`, { body: { visitorId, reason }, empty: true }),

    getPrivacySettings: (viewerId) =>
      call<PrivacySettings>('GET', `/privacy/settings?visitorId=${seg(viewerId)}`),

    setPrivacySettings: (viewerId, patch: PrivacySettingsPatch) =>
      call<PrivacySettings>('PATCH', '/privacy/settings', { body: { ...patch, visitorId: viewerId } }),
  }
}
