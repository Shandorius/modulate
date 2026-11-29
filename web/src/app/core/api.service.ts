import { Injectable, InjectionToken, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  Capacitor,
  CapacitorHttp,
  HttpOptions,
  HttpResponse,
} from '@capacitor/core';
import { DEFAULT_API_BASE } from './app-config';
import { TokenStorageService } from './token-storage.service';

export type NativeHttpRequest = (options: HttpOptions) => Promise<HttpResponse>;

export const NATIVE_HTTP = new InjectionToken<NativeHttpRequest>('NATIVE_HTTP', {
  providedIn: 'root',
  factory: () => (options) => CapacitorHttp.request(options),
});

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly tokens = inject(TokenStorageService);
  private readonly nativeHttp = inject(NATIVE_HTTP);

  // Set after the WebView has failed once and the native stack succeeded.
  // Every later request then goes straight through Android's HTTP client.
  private useNativeHttp = false;

  private get native(): boolean {
    return Capacitor.isNativePlatform();
  }

  private apiRoot(): string {
    if (!this.native) return '';
    return this.tokens.instanceUrl() || DEFAULT_API_BASE;
  }

  /** Check that the configured instance answers before we store credentials. */
  async probe(): Promise<void> {
    await this.request('GET', '/health');
  }

  /** Resolve a server-relative media URL for the current platform. */
  url(path: string | null | undefined): string {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return `${this.apiRoot()}${path}`;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', `/api/v1${path}`);
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.request<T>('POST', `/api/v1${path}`, body);
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', `/api/v1${path}`, body);
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', `/api/v1${path}`, body);
  }

  delete<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('DELETE', `/api/v1${path}`, body);
  }

  auth<T>(method: 'POST' | 'GET', path: string, body?: unknown): Promise<T> {
    return this.request<T>(method, path, body);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const token = this.tokens.token();

    if (this.native && this.useNativeHttp) {
      return this.nativeRequest<T>(method, path, body, token);
    }

    const headers = token
      ? new HttpHeaders({ Authorization: `Bearer ${token}` })
      : undefined;

    try {
      return await firstValueFrom(
        this.http.request<T>(method, `${this.apiRoot()}${path}`, {
          body,
          headers,
          // Cookies are a web-only session mechanism. Native clients use
          // bearer tokens, and sending credentials cross-origin would be
          // rejected by the browser's CORS rules for a wildcard origin.
          withCredentials: !this.native,
          observe: 'body',
        }),
      );
    } catch (error) {
      const response = error as HttpErrorResponse;
      const payload = response.error as
        | { error?: { code?: string; message?: string } }
        | undefined;
      const status = Number(response.status) || 0;

      // A zero status is a WebView-level failure: CORS, mixed content, DNS or
      // a blocked route. Android's own HTTP stack is not subject to those
      // rules, so try it once before giving up.
      if (this.native && status === 0) {
        try {
          const result = await this.nativeRequest<T>(method, path, body, token);
          this.useNativeHttp = true;
          return result;
        } catch {
          // Fall through to the WebView error; it is the more useful one.
        }
      }

      const message =
        status === 0
          ? `Could not reach ${this.apiRoot() || 'your Modulate server'}. Check the address (it usually starts with https://) and that this device is online.`
          : payload?.error?.message || response.message || 'Request failed.';
      throw new ApiError(message, status, payload?.error?.code);
    }
  }

  private async nativeRequest<T>(
    method: string,
    path: string,
    body: unknown,
    token: string | null,
  ): Promise<T> {
    const response = await this.nativeHttp({
      method,
      url: `${this.apiRoot()}${path}`,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { data: body }),
      connectTimeout: 15000,
      readTimeout: 30000,
      responseType: 'json',
    });

    const status = Number(response.status) || 0;
    let data = response.data as
      | { error?: { code?: string; message?: string } }
      | string
      | undefined;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        // Leave non-JSON responses as-is.
      }
    }

    if (status >= 200 && status < 300) {
      return data as T;
    }

    const payload = typeof data === 'object' && data ? data : undefined;
    throw new ApiError(
      payload?.error?.message || `Request failed (HTTP ${status}).`,
      status,
      payload?.error?.code,
    );
  }
}
