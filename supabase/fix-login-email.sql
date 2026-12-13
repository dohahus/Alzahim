-- ════════════════════════════════════════════════════════════════════
--  بريد الدخول يُقرأ من نظام المصادقة لا من عمود الجدول
--
--  الخلل: الموقع يحسب عنوان الدخول من عمود email في سطر المستخدم. وكانت
--  نافذة «تعديل مستخدم» تفتح وخانة البريد فارغة (البريد لم يكن يُحمَّل أصلاً)،
--  فأي حفظ للسطر يفرّغ العمود. وعندها يبني الموقع عنواناً اصطناعياً
--  (اسم_المستخدم@zahemlaw.app) لا وجود له في المصادقة، فيُرفض الدخول
--  ويظنّ صاحبه أن المشكلة في كلمة المرور.
--
--  العلاج هنا: claim_account تقرأ العنوان من حساب المصادقة نفسه عبر المعرّف،
--  فلا يقفل العمودُ حساباً بعد اليوم مهما أُفرغ. ويُطابَق المستخدم أيضاً ببريد
--  حساب مصادقته، لا ببريد الجدول وحده.
-- ════════════════════════════════════════════════════════════════════

create or replace function claim_account(p_identifier text, p_password text)
returns table (auth_email text, kind text, already_registered boolean)
  language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id      text := lower(btrim(p_identifier));
  v_pending pending_accounts;
  v_staff   staff;
  v_client  clients;
  v_mail    text;
  v_n       int;
begin
  select * into v_pending from pending_accounts
   where lower(username) = v_id or lower(email) = v_id
   order by (lower(username) = v_id) desc limit 1;
  if v_pending.username is not null
     and v_pending.password_hash = crypt(p_password, v_pending.password_hash) then
    return query select auth_email_for(v_pending.username, v_pending.email), v_pending.kind, false;
    return;
  end if;

  -- حساب المكتب: اسم المستخدم، أو بريد الجدول، أو بريد حساب المصادقة
  select count(*) into v_n from staff s left join auth.users u on u.id = s.id
   where lower(s.username) = v_id or lower(s.email) = v_id or lower(u.email) = v_id;
  if v_n > 1 then
    raise exception 'المعرّف «%» يطابق أكثر من حساب — راجع مدير المكتب', p_identifier;
  end if;
  select s.* into v_staff from staff s left join auth.users u on u.id = s.id
   where lower(s.username) = v_id or lower(s.email) = v_id or lower(u.email) = v_id;
  if v_staff.id is not null then
    select u.email::text into v_mail from auth.users u where u.id = v_staff.id;
    return query select coalesce(v_mail, auth_email_for(v_staff.username, v_staff.email)),
                        'staff'::text, true;
    return;
  end if;

  -- الموكل: اسم المستخدم، أو رقم الهوية، أو بريد الجدول، أو بريد حساب المصادقة
  select count(*) into v_n from clients c left join auth.users u on u.id = c.auth_user_id
   where lower(c.username) = v_id or lower(c.email) = v_id
      or lower(c.id_num) = v_id or lower(u.email) = v_id;
  if v_n > 1 then
    raise exception 'المعرّف «%» يطابق أكثر من حساب — راجع مدير المكتب', p_identifier;
  end if;
  select c.* into v_client from clients c left join auth.users u on u.id = c.auth_user_id
   where lower(c.username) = v_id or lower(c.email) = v_id
      or lower(c.id_num) = v_id or lower(u.email) = v_id;
  if v_client.id is not null then
    select u.email::text into v_mail from auth.users u where u.id = v_client.auth_user_id;
    return query select coalesce(v_mail, auth_email_for(v_client.username, v_client.email)),
                        'client'::text, true;
    return;
  end if;

  raise exception 'بيانات الدخول غير صحيحة';
end;
$$;

-- إعادة البريد المفقود إلى سطور المكتب (يُصلح مازن) — لا يُلمس عمود غير فارغ
update staff s set email = u.email
from auth.users u
where u.id = s.id and s.email is null and u.email is not null;

-- اسم دخول عبدالله ما زال «عبد الله» بمسافة عربية، فكتابة abdullah تُردّ
-- وكأن الرمز خاطئ. الاسم abdullah متاح الآن بعد أن عاد سطر مازن إليه.
update staff set username = 'abdullah'
 where id = '140719c6-02a1-4fff-9f40-50053ec8a19b'
   and not exists (select 1 from staff x where lower(x.username) = 'abdullah');

select s.username as اسم_الدخول, s.email as بريد_الجدول, u.email as بريد_الدخول,
       case when lower(coalesce(s.email,'')) = lower(u.email) then 'سليم' else 'متفاوت' end as الحالة
from staff s join auth.users u on u.id = s.id
order by s.username;
