"""API errors: a human-readable message plus a stable machine-readable code."""
import errno
import re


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


# OS failures become a stable code and a plain message. The raw OS text, which can
# carry file names and paths, never reaches the client.
_OS_ERRORS = {
    errno.ENOENT: ('FILE_NOT_FOUND', 'That file or folder was not found.'),
    errno.ENOTDIR: ('FILE_NOT_FOUND', 'That file or folder was not found.'),
    errno.EACCES: ('FILE_FORBIDDEN', 'Aterus does not have permission to open that file.'),
    errno.EPERM: ('FILE_FORBIDDEN', 'Aterus does not have permission to open that file.'),
    errno.ELOOP: ('FILE_FORBIDDEN', 'Links are not followed.'),
    errno.EISDIR: ('NOT_A_FILE', 'Only regular files are supported.'),
    errno.EEXIST: ('FILE_EXISTS', 'A file with that name already exists.'),
    errno.ENOSPC: ('STORAGE_FULL', 'There is not enough free disk space.'),
    errno.ENAMETOOLONG: ('NAME_TOO_LONG', 'That name is too long.'),
}
_EDQUOT = getattr(errno, 'EDQUOT', None)
if _EDQUOT is not None:
    _OS_ERRORS[_EDQUOT] = _OS_ERRORS[errno.ENOSPC]


def from_os_error(error):
    code, message = _OS_ERRORS.get(error.errno, ('FILE_UNAVAILABLE', 'That file is unavailable right now.'))
    return ApiError(message, code)


# Local path shapes: POSIX absolute (/tmp, /Users/x), a path right after a colon (cwd:/x, but not
# the // of a URL), file: URLs, home (~/), Windows drive (C:\ or C:/) and UNC (\\server\share);
# plus raw OS error text. Web URLs and words like "and/or" are kept.
_LEAKS = re.compile(r'(?<![\w.:/~])/[\w.-]+|:/(?!/)|(?i:file):/|~/|(?<![A-Za-z])[A-Za-z]:[\\/]'
                    r'|\\\\[\w.-]+\\|\[Errno|Errno \d|Traceback')


def safe_message(message, private=()):
    """Return message unless it looks like it carries a local path or raw OS text."""
    text = str(message)
    if _LEAKS.search(text) or any(value and value in text for value in private):
        return None
    return text
