jQuery(document).ready(function ($) {
  var qbResyncBaseline = null;
  var baselineField = document.getElementById("qb_resync_baseline");
  if (baselineField) {
    qbResyncBaseline = String(baselineField.value || "");
  }

  // Show/hide the URL field and the Sazito hint.
  $("#qb_store_type").on("change", function () {
    var type = $(this).val();
    if (type === "digify" || type === "sazito") {
      $("#qb_url_wrapper").slideDown();
    } else {
      $("#qb_url_wrapper").slideUp();
    }
    if (type === "sazito") {
      $("#qb_sazito_hint").slideDown();
    } else {
      $("#qb_sazito_hint").slideUp();
    }
    // Pakhshe Fahim is single-brand; the store name field is unnecessary.
    if (type === "pakhshefahim") {
      $("#qb_store_name_wrapper").slideUp();
    } else {
      $("#qb_store_name_wrapper").slideDown();
    }
  });

  // =============================================
  // Meta box 'Update price' button (via WordPress REST)
  // =============================================
  $("#qb_fetch_price_btn").on("click", function (e) {
    e.preventDefault();

    var btn = $(this);
    var post_id = btn.data("post_id");
    var resDiv = $("#qb_fetch_result");

    var payload = {
      post_id: post_id,
      store_type: $("#qb_store_type").val(),
      store_url: $("#qb_store_url").val(),
      ext_id: $("#qb_product_id").val(),
      porsant: $("#qb_porsant").val(),
      porsant_type: $('input[name="yf_qeymat_porsant_type"]:checked').val(),
      store_name: $("#qb_store_name").val(),
    };

    if (!payload.store_type || !payload.ext_id) {
      resDiv.html(
        '<span style="color:red; font-weight:bold;">نوع فروشگاه و شناسهٔ محصول در فروشگاه را پر کنید.</span>',
      );
      return;
    }

    btn.text("در حال بروزرسانی...").prop("disabled", true);
    resDiv.html('<span style="color:#0073aa;">در حال ارتباط با سرویس...</span>');

    $.ajax({
      url: qb_admin.rest_url,
      method: "POST",
      contentType: "application/json",
      dataType: "json",
      beforeSend: function (xhr) {
        xhr.setRequestHeader("X-WP-Nonce", qb_admin.rest_nonce);
      },
      data: JSON.stringify(payload),
      success: function (response) {
        var status = response && response.status ? response.status : "";
        var message = "قیمت بروزرسانی شد.";
        var color = "green";
        var notFound =
          status === "deleted" ||
          (response && response.still_linked === false) ||
          status === "missing";

        if (status === "deleted" || (response && response.still_linked === false)) {
          message = "پیدا نشد";
          color = "red";
        } else if (status === "unchanged") {
          message = "قیمت تغییری نداشت.";
        } else if (status === "missing") {
          message = "این محصول دیگر به فروشگاهی وصل نیست.";
          color = "red";
        } else if (status === "error") {
          message = (response && response.message) || "باز هم خطا داد.";
          color = "red";
        }

        resDiv.html(
          '<span style="color:' + color + '; font-weight:bold;">' + message + "</span>",
        );

        // Sazito: show the extracted numeric ID instead of the entered URL.
        if (response && response.ext_id) {
          $("#qb_product_id").val(response.ext_id);
        }

        // A 'not found' result must not refresh the page.
        if (status !== "error" && !notFound) {
          setTimeout(function () {
            location.reload();
          }, 1200);
        } else {
          btn.text("بروزرسانی قیمت").prop("disabled", false);
        }
      },
      error: function (xhr) {
        var message = "ارتباط با سرور برقرار نشد.";

        if (xhr.responseJSON && xhr.responseJSON.message) {
          message = xhr.responseJSON.message;
        } else if (xhr.responseJSON && xhr.responseJSON.data) {
          message = xhr.responseJSON.data;
        } else if (xhr.status === 0) {
          message = "شبکه پاسخ نداد.";
        }

        resDiv.html(
          '<span style="color:red; font-weight:bold;">' + message + "</span>",
        );
        btn.text("بروزرسانی قیمت").prop("disabled", false);
      },
    });
  });

  // =============================================
  // Unlink a product (single button)
  // =============================================
  $(".qb-unlink-btn").on("click", function (e) {
    e.preventDefault();

    if (
      !confirm(
        "اتصال این محصول قطع شود؟ بروزرسانی خودکارش متوقف می‌شود.",
      )
    ) {
      return;
    }

    var btn = $(this);
    var post_id = btn.data("post_id");
    var row = btn.closest("tr");

    btn.prop("disabled", true).text("در حال حذف...");

    $.ajax({
      url: qb_admin.ajax_url,
      type: "POST",
      data: {
        action: "qb_unlink_product",
        nonce: qb_admin.ajax_nonce,
        post_id: post_id,
      },
      success: function (response) {
        if (response.success) {
          row.fadeOut(400, function () {
            $(this).remove();
          });
        } else {
          alert(response.data);
          btn.prop("disabled", false).text("حذف اتصال");
        }
      },
      error: function () {
        alert("ارتباط با سرور برقرار نشد.");
        btn.prop("disabled", false).text("حذف اتصال");
      },
    });
  });

  // =============================================
  // Clear deleted-product history
  // =============================================
  $("#qb_clear_deleted_btn").on("click", function (e) {
    e.preventDefault();

    if (
      !confirm(
        "تاریخچهٔ محصولات حذف‌شده پاک شود؟ این کار برگشت‌پذیر نیست.",
      )
    ) {
      return;
    }

    var btn = $(this);
    btn.prop("disabled", true).text("در حال پاک کردن...");

    $.ajax({
      url: qb_admin.ajax_url,
      type: "POST",
      data: {
        action: "qb_clear_deleted_history",
        nonce: qb_admin.ajax_nonce,
      },
      success: function (response) {
        if (response.success) {
          location.reload();
        } else {
          alert(response.data);
          btn.prop("disabled", false).text("پاک کردن تاریخچه");
        }
      },
      error: function () {
        alert("ارتباط با سرور برقرار نشد.");
        btn.prop("disabled", false).text("پاک کردن تاریخچه");
      },
    });
  });

  // =============================================
  // Clear the sync log
  // =============================================
  $("#qb_clear_log_btn").on("click", function (e) {
    e.preventDefault();

    if (!confirm("همهٔ گزارش بروزرسانی پاک شود؟")) {
      return;
    }

    var btn = $(this);
    btn.prop("disabled", true).text("در حال پاک کردن...");

    $.ajax({
      url: qb_admin.ajax_url,
      type: "POST",
      data: {
        action: "qb_clear_sync_log",
        nonce: qb_admin.ajax_nonce,
      },
      success: function (response) {
        if (response.success) {
          location.reload();
        } else {
          alert(response.data);
          btn.prop("disabled", false).text("پاک کردن گزارش");
        }
      },
      error: function () {
        alert("ارتباط با سرور برقرار نشد.");
        btn.prop("disabled", false).text("پاک کردن گزارش");
      },
    });
  });

  // =============================================
  // Resync a single failed product
  // =============================================
  $(document).on("click", ".qb-resync-btn", function (e) {
    e.preventDefault();

    var btn = $(this);
    if (btn.prop("disabled")) {
      return;
    }

    var cell = btn.closest("td");
    var status = cell.find(".qb-resync-status");
    var identifier = btn.data("identifier");

    btn.prop("disabled", true).text("در حال بروزرسانی...");
    status.removeClass("qb-status--ok qb-status--warn qb-status--err qb-status--muted").text("");

    $.ajax({
      url: qb_admin.ajax_url,
      type: "POST",
      dataType: "json",
      data: {
        action: "qb_resync_product",
        nonce: qb_admin.ajax_nonce,
        identifier: identifier,
      },
      success: function (response) {
        if (!response || !response.success) {
          var failMessage =
            response && response.data ? response.data : "بروزرسانی انجام نشد.";
          status.addClass("qb-status--err").text(failMessage);
          btn.prop("disabled", false).text("بروزرسانی");
          return;
        }

        var data = response.data || {};
        var text = "بروزرسانی شد";
        var cls = "qb-status--ok";

        if (data.still_linked === false || data.status === "deleted") {
          text = "در فروشگاه پیدا نشد";
          cls = "qb-status--warn";
        } else if (data.status === "missing") {
          text = "دیگر وصل نیست";
          cls = "qb-status--warn";
        } else if (data.status === "unchanged") {
          text = "تغییری نداشت";
          cls = "qb-status--muted";
        } else if (data.status === "error") {
          text = data.message || "باز هم خطا داد";
          cls = "qb-status--err";
        }

        status.addClass(cls).text(text);
        setTimeout(function () {
          location.reload();
        }, 1200);
      },
      error: function (xhr) {
        var message =
          xhr && xhr.responseJSON && xhr.responseJSON.data
            ? xhr.responseJSON.data
            : "ارتباط با سرور برقرار نشد.";
        status.addClass("qb-status--err").text(message);
        btn.prop("disabled", false).text("بروزرسانی");
      },
    });
  });

  // =============================================
  // Resync all failed products (one request)
  // =============================================
  $("#qb_resync_errors_btn").on("click", function (e) {
    e.preventDefault();

    var btn = $(this);
    if (btn.prop("disabled")) {
      return;
    }

    var msg = $("#qb_resync_errors_msg");
    btn.prop("disabled", true).text("در حال شروع...");
    msg.removeClass("qb-status--ok qb-status--err").text("");

    $.ajax({
      url: qb_admin.ajax_url,
      type: "POST",
      dataType: "json",
      data: {
        action: "qb_resync_errors",
        nonce: qb_admin.ajax_nonce,
      },
      success: function (response) {
        if (!response || !response.success) {
          msg
            .addClass("qb-status--err")
            .text(
              response && response.data
                ? response.data
                : "شروع بازبررسی انجام نشد.",
            );
          btn.prop("disabled", false).text("بروزرسانی همهٔ این محصول‌ها");
          return;
        }

        msg
          .addClass("qb-status--ok")
          .text(
            typeof response.data === "string"
              ? response.data
              : "بازبررسی خطاها شروع شد.",
          );
        btn.text("در حال انجام...");
      },
      error: function (xhr) {
        var message =
          xhr && xhr.responseJSON && xhr.responseJSON.data
            ? xhr.responseJSON.data
            : "ارتباط با سرور برقرار نشد.";
        msg.addClass("qb-status--err").text(message);
        btn.prop("disabled", false).text("بروزرسانی همهٔ این محصول‌ها");
      },
    });
  });

  // =============================================
  // Live stats strip for the 12-hour cycle (AJAX polling)
  // =============================================
  (function () {
    var box = document.getElementById("qb_tick_stats");
    if (!box || typeof qb_admin === "undefined" || !qb_admin.ajax_url) {
      return;
    }

    var interval = parseInt(qb_admin.stats_poll, 10);
    if (isNaN(interval) || interval < 5000) {
      interval = 15000;
    }

    var retryDelay = 60000;
    var timer = null;
    var xhr = null;
    var failures = 0;
    var resyncSeen = qbResyncBaseline;

    function setOffline(on) {
      var el = box.querySelector(".qb-offline");

      if (on && !el) {
        el = document.createElement("span");
        el.className = "qb-pill qb-pill--muted qb-offline";
        el.textContent = "ارتباط با سرور قطع شد";
        (box.querySelector(".qb-badges") || box).appendChild(el);
      } else if (!on && el && el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }

    function schedule(ms) {
      clearTimeout(timer);
      timer = setTimeout(load, ms);
    }

    function load() {
      clearTimeout(timer);

      // No requests in a hidden tab; refresh immediately when the tab becomes visible again.
      if (document.hidden) {
        schedule(interval);
        return;
      }

      if (xhr) {
        xhr.abort();
        xhr = null;
      }

      xhr = $.ajax({
        url: qb_admin.ajax_url,
        type: "POST",
        dataType: "json",
        data: {
          action: "qb_get_tick_stats",
          nonce: qb_admin.ajax_nonce,
        },
        success: function (response) {
          if (!response || !response.success || !response.data) {
            failures++;
            setOffline(failures >= 3);
            schedule(failures >= 3 ? retryDelay : interval);
            return;
          }

          failures = 0;
          setOffline(false);

          if (typeof response.data.inner === "string") {
            box.innerHTML = response.data.inner;
          }

          if (box.classList) {
            box.classList.toggle("is-running", !!response.data.running);
          }

          // If a manual error resync just finished, refresh the table too.
          var finished =
            response.data.resync && response.data.resync.finished_at
              ? String(response.data.resync.finished_at)
              : "";

          if (resyncSeen !== null && finished && finished !== resyncSeen) {
            resyncSeen = finished;
            location.reload();
            return;
          }

          schedule(interval);
        },
        error: function (request, status) {
          if (status === "abort") {
            return;
          }

          failures++;
          setOffline(failures >= 3);
          schedule(failures >= 3 ? retryDelay : interval);
        },
        complete: function () {
          xhr = null;
        },
      });
    }

    $(document).on("visibilitychange", function () {
      if (!document.hidden) {
        failures = 0;
        load();
      }
    });

    schedule(interval);
  })();

  // =============================================
  // Server scheduler (cron) modal
  // =============================================
  (function () {
    var dialog = document.getElementById("qb_cron_modal");
    var openBtn = document.querySelector(".qb-cron-open");
    if (!dialog || !openBtn || typeof dialog.showModal !== "function") {
      return;
    }

    var closeBtn = dialog.querySelector(".qb-cron-modal__close");

    openBtn.addEventListener("click", function () {
      dialog.showModal();
      if (closeBtn) {
        closeBtn.focus();
      }
    });

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        dialog.close();
      });
    }

    // Clicking the dark backdrop closes the modal.
    dialog.addEventListener("click", function (e) {
      if (e.target === dialog) {
        dialog.close();
      }
    });

    dialog.addEventListener("close", function () {
      openBtn.focus();
    });
  })();

  // =============================================
  // Copy server scheduler URL/command
  // =============================================
  $(document).on("click", ".qb-copy-btn", function () {
    var btn = $(this);
    var text = String(btn.attr("data-copy") || "");
    if (!text) {
      return;
    }

    var done = function () {
      var original = btn.text();
      btn.text("کپی شد").addClass("is-copied");
      setTimeout(function () {
        btn.text(original).removeClass("is-copied");
      }, 1500);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        fallbackCopy(text, done);
      });
    } else {
      fallbackCopy(text, done);
    }
  });

  function fallbackCopy(text, done) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
      done();
    } catch (e) {
      // Copy failed; the selected text is left as-is.
    }
    document.body.removeChild(area);
  }
});
