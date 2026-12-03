import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Marks a route handler or controller as exempt from global authentication. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
