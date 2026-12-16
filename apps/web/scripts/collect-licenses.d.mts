export const REQUIRED_LICENSE_FILES: string[];
export const SEMANTIC_LICENSE_FILES: string[];
export function viteCoreLicense(md: string): string;
export function collectLicenses(publicDir?: string): void;
export function missingLicenses(dist: string): string[];
