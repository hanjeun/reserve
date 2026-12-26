export const MY_ACTIVITY_TABS = [
    { value: 'posts', label: '내 게시글' },
    { value: 'reviews', label: '내 리뷰' },
    { value: 'favorites', label: '찜' },
];

export const activityTab = (value?: string | null) => MY_ACTIVITY_TABS.some(option => option.value === value) ? value : 'posts';
