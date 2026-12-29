type StubAnswer = {
  status: number;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
};

type StubRequest = (
  method: string,
  path: string,
  headers: Record<string, string>,
  body: FormData | undefined,
) => Promise<StubAnswer>;

/** A `fetch` that answers from the test itself, so no request leaves the process. */
export function stubFetch(answer: StubRequest): typeof fetch {
  return async (url, init) => {
    const { status, headers, body } = await answer(
      init?.method ?? "GET",
      new URL(String(url)).pathname,
      init?.headers as Record<string, string>,
      init?.body as FormData | undefined,
    );
    return new Response(body as BodyInit | undefined, { status, headers });
  };
}
