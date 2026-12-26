import api from '../api/axios';

type NoticeSummary = { id: number; title: string; isImportant: boolean; createdAt: string };

const noticeService = {
    getHighlights: (limit: number = 3) => api.get<NoticeSummary[]>('/api/notices/highlights', { params: { limit } }),
};

export default noticeService;
