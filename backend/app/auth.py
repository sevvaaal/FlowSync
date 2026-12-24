"""Auth module: bcrypt passwords (cost 12), JWT tokens and roles."""

from datetime import UTC, datetime, timedelta

import bcrypt
import jwt
from fastapi import Depends, Request

from .errors import ApiError
from .models import User

TOKEN_LIFETIME = timedelta(hours=8)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(12)).decode()


UNKNOWN_USER_HASH = hash_password("no such user")


def verify_password(password: str, user: User | None) -> bool:
    # Hash even for an unknown e-mail, so the timing does not reveal accounts.
    stored = user.password_hash if user else UNKNOWN_USER_HASH
    return bcrypt.checkpw(password.encode(), stored.encode()) and user is not None


def make_token(user: User, secret: str) -> str:
    return jwt.encode({"sub": user.user_id, "role": user.role, "exp": datetime.now(UTC) + TOKEN_LIFETIME}, secret,
                      algorithm="HS256")


def session_json(user: User, secret: str) -> dict:
    return {"token": make_token(user, secret), "role": user.role, "userId": user.user_id, "fullName": user.full_name,
            "businessId": user.business_id}


def current_user(request: Request) -> User:
    platform = request.app.state.platform
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    try:
        claims = jwt.decode(token if scheme.lower() == "bearer" else "", platform.secret, algorithms=["HS256"])
    except jwt.InvalidTokenError:
        raise ApiError(401, "UNAUTHORIZED", "Sign in to continue.") from None
    with platform.session() as s:
        user = s.get(User, claims["sub"])
    if user is None:
        raise ApiError(401, "UNAUTHORIZED", "Sign in to continue.")
    return user


def require(*roles: str):
    def check(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise ApiError(403, "FORBIDDEN", "Your account cannot do this.")
        return user

    return check
