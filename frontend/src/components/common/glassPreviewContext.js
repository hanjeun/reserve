import { createContext, useContext } from 'react';

export const GlassPreviewContext = import.meta.env.VITE_RESERVE_GLASS_PREVIEW ? createContext(null) : null;
export const useGlassPreview = import.meta.env.VITE_RESERVE_GLASS_PREVIEW
    ? function useGlassPreview() { return useContext(GlassPreviewContext); }
    : () => null;
