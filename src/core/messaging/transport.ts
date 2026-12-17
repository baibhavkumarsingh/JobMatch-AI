import { browser } from 'wxt/browser';
import type {
  ExtensionContextName,
  ExtensionMessage,
  MessageResult,
} from '../types/messages';
import { createErrorResult, isMessageResult } from './validator';

export const DEFAULT_MESSAGE_TIMEOUT_MS = 4000;

export interface RuntimeSender {
  sendMessage(message: unknown): Promise<unknown>;
}

/**
 * Sends a typed extension message with an explicit timeout and structured
 * error handling for missing receivers, runtime disconnects, or invalid replies.
 */
export async function sendExtensionMessage<T>(
  message: ExtensionMessage,
  options?: {
    timeoutMs?: number;
    sender?: RuntimeSender;
    targetContext?: ExtensionContextName;
  },
): Promise<MessageResult<T>> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_MESSAGE_TIMEOUT_MS;
  const targetContext = options?.targetContext ?? 'background';
  const runtimeSender: RuntimeSender | undefined =
    options?.sender ??
    (browser?.runtime?.sendMessage
      ? {
          sendMessage: (payload: unknown) => browser.runtime.sendMessage(payload),
        }
      : undefined);

  if (!runtimeSender) {
    return createErrorResult<T>(
      'NO_RECEIVER',
      'Browser runtime messaging API is unavailable in this context.',
      targetContext,
    );
  }

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  try {
    const responsePromise = runtimeSender.sendMessage(message);
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new Error(`TIMEOUT:${timeoutMs}`));
      }, timeoutMs);
    });

    const rawResponse = await Promise.race([responsePromise, timeoutPromise]);

    if (!isMessageResult<T>(rawResponse)) {
      return createErrorResult<T>(
        'INVALID_MESSAGE',
        `Received an unexpected response format from ${targetContext}.`,
        targetContext,
      );
    }

    return rawResponse;
  } catch (err) {
    const messageText = err instanceof Error ? err.message : String(err);

    if (messageText.startsWith('TIMEOUT:')) {
      return createErrorResult<T>(
        'TIMEOUT',
        `Timed out after ${timeoutMs} ms waiting for ${targetContext} response.`,
        targetContext,
      );
    }

    if (
      messageText.includes('Receiving end does not exist') ||
      messageText.includes('Could not establish connection') ||
      messageText.includes('message port closed')
    ) {
      return createErrorResult<T>(
        targetContext === 'offscreen' ? 'OFFSCREEN_UNAVAILABLE' : 'NO_RECEIVER',
        `${targetContext} receiver is unavailable (${messageText}).`,
        targetContext,
      );
    }

    return createErrorResult<T>('UNKNOWN_ERROR', messageText, targetContext);
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}
