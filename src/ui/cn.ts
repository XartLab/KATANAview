// SPDX-License-Identifier: AGPL-3.0-only
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** shadcn 的 cn：拼类名，后写的 Tailwind 类盖住前面冲突的（调用方传 className 能改样式）。 */
export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs))
