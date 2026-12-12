<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CameraController;
use App\Http\Controllers\Api\CleaningTaskController;
use App\Http\Controllers\Api\DetectionController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\SettingsController;
use App\Http\Controllers\Api\StatsController;
use App\Http\Controllers\Api\TodayReportController;
use App\Http\Controllers\Api\WasteLoadController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\MissedDetectionController;
use App\Http\Controllers\Api\TrainingJobController;
use App\Http\Controllers\Api\WasteCatalogController;
use Illuminate\Support\Facades\Route;

Route::post('/login', [AuthController::class, 'login']);

Route::middleware('auth:sanctum')->group(function () {
    // Every signed-in account, including Resident users.
    Route::get('/user', [AuthController::class, 'me']);
    Route::post('/user/avatar', [AuthController::class, 'updateAvatar']);
    Route::delete('/user/avatar', [AuthController::class, 'removeAvatar']);
    // The same cleanup-threshold status the Main and Live Monitoring dashboards poll.
    Route::get('/waste-load', [WasteLoadController::class, 'show']);
    // Bounding boxes only (the overlay cache Live Monitoring falls back to).
    Route::get('/detections/live', [DetectionController::class, 'live']);

    // Implementor Dashboard (field accounts): cleaning tasks made by the
    // cleanup-threshold alert. "submit" reports the waste as Collected.
    Route::middleware('role:resident')->prefix('resident')->group(function () {
        Route::get('/overview', [TodayReportController::class, 'residentOverview']);
        Route::get('/tasks', [CleaningTaskController::class, 'residentIndex']);
        Route::get('/tasks/{cleaningTask}', [CleaningTaskController::class, 'residentShow']);
        Route::post('/tasks/{cleaningTask}/acknowledge', [CleaningTaskController::class, 'acknowledge']);
        Route::post('/tasks/{cleaningTask}/submit', [CleaningTaskController::class, 'submit']);
    });
});

// BSI / admin screens. Field accounts (Implementor / Resident) get 403 here.
Route::middleware(['auth:sanctum', 'role:staff'])->group(function () {
    Route::get('/cleaning-tasks', [CleaningTaskController::class, 'index']);
    // The BSI checks the live camera feed, then verifies or returns for re-cleaning.
    Route::post('/cleaning-tasks/{cleaningTask}/verify', [CleaningTaskController::class, 'verify']);
    Route::post('/cleaning-tasks/{cleaningTask}/return', [CleaningTaskController::class, 'returnForCleaning']);

    Route::get('/cameras', [CameraController::class, 'index']);
    Route::post('/cameras', [CameraController::class, 'store']);
    Route::put('/cameras/{camera}', [CameraController::class, 'update']);
    Route::delete('/cameras/{camera}', [CameraController::class, 'destroy']);
    Route::post('/cameras/{camera}/test', [CameraController::class, 'test']);
    Route::post('/cameras/probe', [CameraController::class, 'probe']);

    Route::get('/detections', [DetectionController::class, 'index']);
    Route::post('/detections', [DetectionController::class, 'store']);
    Route::post('/detections/{detection}/review', [DetectionController::class, 'moveToReview']);
    Route::post('/detections/bulk-delete', [DetectionController::class, 'destroyMany']);
    Route::delete('/detections/{detection}', [DetectionController::class, 'destroy']);

    Route::get('/stats/today', [StatsController::class, 'today']);
    Route::get('/reports/today', [TodayReportController::class, 'show']);
    Route::get('/stats/composition', [StatsController::class, 'composition']);
    Route::get('/stats/trends', [StatsController::class, 'trends']);

    Route::get('/settings', [SettingsController::class, 'show']);
    Route::put('/settings', [SettingsController::class, 'update']);

    Route::post('/reports', [ReportController::class, 'store']);
    Route::get('/reports/records', [ReportController::class, 'records']);
    Route::post('/reports/email', [ReportController::class, 'email']);

    Route::get('/notifications', [NotificationController::class, 'index']);
    Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);
    Route::post('/notifications/{notification}/read', [NotificationController::class, 'markRead']);

    Route::get('/missed-detections/classes', [MissedDetectionController::class, 'classes']);
    Route::get('/missed-detections', [MissedDetectionController::class, 'index']);
    Route::post('/missed-detections/bulk-delete', [MissedDetectionController::class, 'destroyMany']);
    Route::post('/missed-detections', [MissedDetectionController::class, 'store']);
    Route::put('/missed-detections/{missedDetection}/annotations', [MissedDetectionController::class, 'updateAnnotations']);
    Route::post('/missed-detections/{missedDetection}/review', [MissedDetectionController::class, 'review']);
    Route::delete('/missed-detections/{missedDetection}', [MissedDetectionController::class, 'destroy']);
    Route::get('/missed-detections/export', [MissedDetectionController::class, 'export']);
    Route::get('/model-metrics', [\App\Http\Controllers\Api\ModelMetricsController::class, 'show']);
    Route::post('/model-metrics/evaluate', [\App\Http\Controllers\Api\ModelMetricsController::class, 'evaluate']);

    Route::get('/training-jobs', [TrainingJobController::class, 'index']);
    Route::put('/training-jobs/sample-limit', [TrainingJobController::class, 'updateSampleLimit']);
    Route::post('/training-jobs', [TrainingJobController::class, 'store']);
    Route::post('/training-jobs/{trainingJob}/pick-data', [TrainingJobController::class, 'pickData']);
    Route::post('/training-jobs/{trainingJob}/start-training', [TrainingJobController::class, 'startTraining']);
    Route::post('/training-jobs/{trainingJob}/retry', [TrainingJobController::class, 'retry']);
    Route::post('/training-jobs/{trainingJob}/dismiss', [TrainingJobController::class, 'dismiss']);
    Route::post('/training-jobs/{trainingJob}/evaluate', [TrainingJobController::class, 'evaluate']);
    Route::post('/training-jobs/{trainingJob}/approve-deployment', [TrainingJobController::class, 'approveDeployment']);
    Route::post('/training-jobs/{trainingJob}/reject', [TrainingJobController::class, 'reject']);
    Route::post('/training-jobs/{trainingJob}/deploy', [TrainingJobController::class, 'deploy']);
    Route::post('/training-jobs/{trainingJob}/rollback', [TrainingJobController::class, 'rollback']);

    Route::get('/waste-catalog', [WasteCatalogController::class, 'index']);
    Route::get('/classes', fn () => response()->json(\App\Support\ClassRegistry::payload()));
    Route::post('/waste-catalog/categories', [WasteCatalogController::class, 'storeCategory']);
    Route::post('/waste-catalog/classifications', [WasteCatalogController::class, 'storeClassification']);
});

Route::post('/detections/live', [DetectionController::class, 'ingestLive'])
    ->middleware('detector.key');

Route::post('/missed-detections/unfamiliar', [MissedDetectionController::class, 'proposeUnfamiliar'])
    ->middleware('detector.key');

Route::get('/settings/detection', [SettingsController::class, 'detectionRuntime'])
    ->middleware('detector.key');

// IP cameras added from the dashboard; the detector starts and stops them on its own.
Route::get('/detector/cameras', [CameraController::class, 'detectorList'])
    ->middleware('detector.key');
