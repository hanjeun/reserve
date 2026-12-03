import api from '../api/axios';

const publicRead = (url, params, signal) => api.get(url, { params, signal, skipAuthRefresh: true });

export default {
    config: signal => publicRead('/api/feed/config', undefined, signal),
    regions: signal => publicRead('/api/feed/regions', undefined, signal),
    list: (params, signal) => params?.favoriteOnly ? api.get('/api/feed/posts', { params, signal }) : publicRead('/api/feed/posts', params, signal),
    detail: (id, signal) => publicRead(`/api/feed/posts/${id}`, undefined, signal),
    author: (id, signal) => publicRead(`/api/profiles/${encodeURIComponent(id)}`, undefined, signal),
    favoriteProfiles: (page, signal) => api.get('/api/feed/me/profile-favorites', { params: { page }, signal }),
    profileFavorite: (id, signal) => api.get(`/api/feed/me/profile-favorites/${encodeURIComponent(id)}`, { signal }),
    setProfileFavorite: (id, liked, signal) => api.put(`/api/feed/me/profile-favorites/${encodeURIComponent(id)}`, { liked }, { signal }),
    authorPosts: (id, params, signal) => publicRead(`/api/profiles/${encodeURIComponent(id)}/posts`, params, signal),
    authorComments: (id, params, signal) => publicRead(`/api/profiles/${encodeURIComponent(id)}/comments`, params, signal),
    authorStores: (id, params, signal) => publicRead(`/api/profiles/${encodeURIComponent(id)}/stores`, params, signal),
    authorReviews: (id, params, signal) => publicRead(`/api/profiles/${encodeURIComponent(id)}/reviews`, params, signal),
    myProfile: signal => api.get('/api/feed/me/profile', { signal }),
    saveProfile: (values, image) => {
        if (!image) return api.put('/api/feed/me/profile', values);
        const body = new FormData();
        body.append('profile', new Blob([JSON.stringify(values)], { type: 'application/json' }));
        body.append('image', image);
        return api.put('/api/feed/me/profile', body);
    },
    uploadProfileAvatar: file => {
        const form = new FormData();
        form.append('image', file);
        return api.put('/api/feed/me/profile/avatar', form);
    },
    deleteProfileAvatar: () => api.delete('/api/feed/me/profile/avatar'),
    myPosts: (params, signal) => api.get('/api/feed/me/posts', { params, signal }),
    upload: file => {
        const form = new FormData();
        form.append('file', file);
        return api.post('/api/feed/media', form);
    },
    create: values => api.post('/api/feed/posts', values),
    update: (id, values) => api.put(`/api/feed/posts/${id}`, values),
    remove: (id, draftRevision) => api.delete(`/api/feed/posts/${id}`, { params: { draftRevision } }),
    report: (id, values) => api.post(`/api/feed/posts/${id}/reports`, values),
    reports: (params, signal) => api.get('/api/admin/feed/reports', { params, signal }),
    reportDetail: (id, signal) => api.get(`/api/admin/feed/reports/${id}`, { signal }),
    audit: (params, signal) => api.get('/api/admin/feed/audit', { params, signal }),
    updateReport: (id, values) => api.patch(`/api/admin/feed/reports/${id}`, values),
    visibility: (id, values) => api.patch(`/api/admin/feed/posts/${id}/visibility`, values),
    newsVisibility: (id, values) => api.patch(`/api/admin/promotions/${id}/visibility`, values),
};
