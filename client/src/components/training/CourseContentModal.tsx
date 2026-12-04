import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/contexts/ToastContext';
import { supabase } from '@/lib/supabase';
import { describeDbError } from '@/lib/dbError';
import { createTrainingDocumentUrl, createTrainingVideoUrl } from '@/lib/training';
import type { TrainingCourse } from '@/types';

type Content = { course: TrainingCourse; video: string | null; document: string | null };

/** Xem nội dung một khóa học (mô tả, video, tài liệu) mà không rời trang đang mở. */
export function CourseContentModal({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const { toast } = useToast();
  const [content, setContent] = useState<Content | null>(null);

  useEffect(() => {
    setContent(null);
    if (!courseId) return;
    let stale = false;
    void (async () => {
      const { data, error } = await supabase.from('training_courses').select('*').eq('id', courseId).single();
      if (error) { toast('Không tải được khóa học: ' + describeDbError(error), 'error'); return; }
      const course = data as TrainingCourse;
      const [video, document] = await Promise.all([
        course.video_path ? createTrainingVideoUrl(course.video_path) : null,
        course.document_path ? createTrainingDocumentUrl(course.document_path) : null,
      ]);
      if (!stale) setContent({ course, video: video?.url ?? null, document: document?.url ?? null });
    })();
    return () => { stale = true; };
  }, [courseId]);

  const course = content?.course;
  const linkClass = 'block break-words text-sm font-semibold text-indigo-700 underline dark:text-indigo-300';

  return <Modal open={!!courseId} onClose={onClose} title="Nội dung khóa học" size="lg">
    {!content || !course ? <p className="py-6 text-center text-sm text-slate-600">Đang tải…</p> : <div className="space-y-3">
      <p className="font-bold text-slate-900 dark:text-slate-100">{course.title}</p>
      <p className="text-sm text-slate-600 dark:text-slate-300">{course.category} · {course.duration_hours} giờ{course.instructor ? ` · ${course.instructor}` : ''}</p>
      {course.description && <p className="whitespace-pre-line text-sm text-slate-900 dark:text-slate-100">{course.description}</p>}
      {content.video && <video controls preload="metadata" className="aspect-video w-full rounded-md bg-slate-900" src={content.video} />}
      {content.document && <a className={linkClass} href={content.document} target="_blank" rel="noreferrer">{course.document_file_name || 'Tệp tài liệu'}</a>}
      {course.resource_url && <a className={linkClass} href={course.resource_url} target="_blank" rel="noreferrer">Liên kết tài liệu</a>}
      {!content.video && !content.document && !course.resource_url && <p className="text-sm text-slate-600">Chưa có video hoặc tài liệu</p>}
    </div>}
  </Modal>;
}
