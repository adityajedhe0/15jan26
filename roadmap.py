
from sqlalchemy import Column, Integer, ForeignKey, DateTime, String
from sqlalchemy.dialects.sqlite import JSON
from datetime import datetime
from app.database import Base

class Roadmap(Base):
    __tablename__ = "roadmaps"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    target_role = Column(String)
    roadmap_data = Column(JSON)
    created_at = Column(DateTime, default=datetime.utcnow)
