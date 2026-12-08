"""API errors: a human-readable message plus a stable machine-readable code."""


class ApiError(ValueError):
    """A client error answered as 400 {"error": message, "code": code}.

    It subclasses ValueError, so code that already catches ValueError keeps working.
    """

    def __init__(self, message, code='BAD_REQUEST'):
        super().__init__(message)
        self.code = code


# Fallback codes by HTTP status, for errors raised without an explicit code
# (including rejections from the HTTP parser itself).
STATUS_CODES = {
    400: 'BAD_REQUEST', 401: 'UNPAIRED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
    405: 'METHOD_NOT_ALLOWED', 408: 'TIMEOUT', 413: 'TOO_LARGE', 414: 'URI_TOO_LONG',
    431: 'HEADERS_TOO_LARGE', 500: 'INTERNAL', 501: 'NOT_IMPLEMENTED', 503: 'BUSY',
    505: 'HTTP_VERSION_NOT_SUPPORTED',
}
